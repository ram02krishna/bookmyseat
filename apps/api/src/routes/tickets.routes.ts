import { Router, Request, Response, NextFunction } from 'express';
import { prisma } from '../db';
import { requireAuth, requireRole } from '../middleware/auth';
import { validateBody } from '../middleware/validate';
import { rateLimit } from '../middleware/rateLimit';
import { CheckInSchema, TransferTicketSchema } from '@repo/shared';
import { AppError } from '../errors';
import { Role, TransferStatus } from '@prisma/client';
import { isLiveCode, parseLiveCode, checkLiveCode, liveQrDataUrl, QR_REFRESH_SECONDS } from '../services/qr.service';
import { transferTicket, cancelPendingTransfer } from '../services/ticketTransfer.service';

export const ticketsRouter = Router();

// stops one person from sending lots of transfer emails
const transferLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 20,
  message: 'You are transferring tickets too quickly. Please try again later.',
});

// Staff check-in endpoint (Atomic conditional update)
ticketsRouter.post(
  '/check-in',
  requireAuth,
  requireRole([Role.STAFF, Role.ORGANIZER]),
  validateBody(CheckInSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { qrToken } = req.body;
      const scanned = qrToken.trim();

      const ticketInclude = {
        owner: true,
        eventSeat: {
          include: {
            seat: true,
            event: {
              include: { venue: true },
            },
          },
        },
        _count: { select: { transfers: true } },
      } as const;

      // 1. Find the ticket. A live code names the ticket by id, an old style code is the qrToken (or ticket id)
      let ticket;
      let live = false;
      let foundByTicketId = false;

      if (isLiveCode(scanned)) {
        live = true;
        const parsed = parseLiveCode(scanned);
        if (!parsed) {
          return next(new AppError(404, 'Invalid ticket: QR code or token not recognized'));
        }
        ticket = await prisma.ticket.findUnique({ where: { id: parsed.ticketId }, include: ticketInclude });
        const verdict = ticket ? checkLiveCode(parsed, ticket) : 'bad';
        if (!ticket || verdict === 'bad') {
          return next(new AppError(404, 'Invalid ticket: QR code or token not recognized'));
        }
        if (verdict === 'expired') {
          return next(new AppError(400, 'This QR code has expired. Ask the holder to show the live code again.'));
        }
      } else {
        let cleanToken = scanned;
        // Extract token if scanned as URL or query parameter
        if (cleanToken.includes('token=')) {
          const match = cleanToken.match(/token=([a-zA-Z0-9_-]+)/);
          if (match && match[1]) cleanToken = match[1];
        } else if (cleanToken.includes('/')) {
          const parts = cleanToken.split('/');
          const lastPart = parts[parts.length - 1];
          if (lastPart && lastPart.length >= 8) cleanToken = lastPart;
        }

        ticket = await prisma.ticket.findFirst({
          where: {
            OR: [
              { qrToken: cleanToken },
              { id: cleanToken },
            ],
          },
          include: ticketInclude,
        });
        foundByTicketId = !!ticket && ticket.qrToken !== cleanToken;
      }

      if (!ticket) {
        return next(new AppError(404, 'Invalid ticket: QR code or token not recognized'));
      }

      // organizers can scan their own events, staff can scan the events of the organizer they work for
      let allowedOrganizerId: string | null = req.user!.userId;
      if (req.user!.role === Role.STAFF) {
        const me = await prisma.user.findUnique({
          where: { id: req.user!.userId },
          select: { staffOfId: true },
        });
        allowedOrganizerId = me?.staffOfId ?? null;
      }
      if (!allowedOrganizerId || ticket.eventSeat.event.organizerId !== allowedOrganizerId) {
        return next(new AppError(403, 'This ticket is for an event you are not allowed to check in'));
      }

      if (ticket.eventSeat.event.status === 'CANCELLED') {
        return next(new AppError(400, 'This event has been cancelled'));
      }

      // a fixed code or the ticket id can be passed on or screenshotted, so it is not enough for these tickets
      if (!live && ticket.eventSeat.event.secureQr) {
        return next(new AppError(400, 'This event uses live QR codes. Scan the QR on the holder’s My tickets page.'));
      }
      if (foundByTicketId && ticket._count.transfers > 0) {
        return next(new AppError(400, 'This ticket was transferred. Scan its current QR code.'));
      }

      const attendee = {
        email: ticket.owner.email,
        eventTitle: ticket.eventSeat.event.title,
        venue: ticket.eventSeat.event.venue.name,
        seat: `Row ${ticket.eventSeat.seat.row}, Seat ${ticket.eventSeat.seat.number}`,
        tier: ticket.eventSeat.seat.tier,
      };

      // 2. Immediate check if already used
      if (ticket.checkedInAt) {
        return res.status(409).json({ error: 'Ticket already used', checkedInAt: ticket.checkedInAt, attendee });
      }

      // 3. Atomic conditional update: set checkedInAt ONLY WHERE it is still null
      const updated = await prisma.$queryRaw<Array<{ id: string; checkedInAt: Date }>>`
        UPDATE "Ticket"
        SET "checkedInAt" = NOW(), "updatedAt" = NOW()
        WHERE id = ${ticket.id} AND "checkedInAt" IS NULL
        RETURNING id, "checkedInAt";
      `;

      if (updated.length === 0) {
        // Concurrently checked in at another gate
        const recheck = await prisma.ticket.findUnique({ where: { id: ticket.id } });
        return res.status(409).json({ error: 'Ticket already used', checkedInAt: recheck?.checkedInAt, attendee });
      }

      return res.status(200).json({
        message: 'Check-in successful',
        ticketId: ticket.id,
        checkedInAt: updated[0]!.checkedInAt,
        attendee,
      });
    } catch (err) {
      next(err);
    }
  }
);

// Send one of my tickets to another email. The old QR stops working straight away.
ticketsRouter.post(
  '/:id/transfer',
  requireAuth,
  transferLimiter,
  validateBody(TransferTicketSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await transferTicket(
        String(req.params.id),
        { id: req.user!.userId, email: req.user!.email },
        req.body.email
      );
      res.status(200).json({
        message: result.hasAccount
          ? `Ticket sent to ${result.toEmail}`
          : `Ticket will appear for ${result.toEmail} when they sign up`,
        ...result,
      });
    } catch (err) {
      next(err);
    }
  }
);

// Take back a transfer that nobody has accepted yet
ticketsRouter.delete(
  '/:id/transfer',
  requireAuth,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      await cancelPendingTransfer(String(req.params.id), { id: req.user!.userId, email: req.user!.email });
      res.status(200).json({ message: 'Transfer cancelled' });
    } catch (err) {
      next(err);
    }
  }
);

// The live QR for a ticket at an event with secure entry. The ticket page asks for a new one every few seconds.
ticketsRouter.get(
  '/:id/qr',
  requireAuth,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const ticket = await prisma.ticket.findUnique({
        where: { id: String(req.params.id) },
        include: {
          eventSeat: { include: { event: { select: { secureQr: true, status: true } } } },
          transfers: { where: { status: TransferStatus.PENDING }, select: { id: true } },
        },
      });

      if (!ticket || ticket.ownerId !== req.user!.userId) {
        return next(new AppError(404, 'Ticket not found'));
      }
      if (!ticket.eventSeat.event.secureQr) {
        return next(new AppError(400, 'This event uses a normal QR code'));
      }
      if (ticket.transfers.length > 0) {
        return next(new AppError(409, 'This ticket is waiting to be transferred'));
      }
      if (ticket.checkedInAt) {
        return next(new AppError(409, 'This ticket has already been used'));
      }

      res.set('Cache-Control', 'no-store');
      res.status(200).json({
        qrDataUrl: await liveQrDataUrl(ticket),
        refreshInSeconds: QR_REFRESH_SECONDS,
      });
    } catch (err) {
      next(err);
    }
  }
);
