import { Router, Request, Response, NextFunction } from 'express';
import qrcode from 'qrcode';
import { prisma } from '../db';
import { requireAuth } from '../middleware/auth';
import { validateBody } from '../middleware/validate';
import { ConfirmOrderSchema, ValidatePromoSchema } from '@repo/shared';
import { createAndConfirmBooking } from '../services/order.service';
import { resolvePromoForEvent } from '../services/promo.service';
import { redisConnection } from '../redis';
import { TransferStatus } from '@prisma/client';
import { MAX_TRANSFERS_PER_TICKET } from '../services/ticketTransfer.service';
import { parsePagination } from '../lib/pagination';

export const ordersRouter = Router();

// Preview promo discount at checkout before confirming
ordersRouter.post(
  '/validate-promo',
  validateBody(ValidatePromoSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { eventId, subtotalCents, code } = req.body;
      const { promo, discountCents, totalCents } = await resolvePromoForEvent(eventId, code, subtotalCents);
      res.status(200).json({
        valid: true,
        code: promo.code,
        discountType: promo.discountType,
        discountValue: promo.discountValue,
        discountCents,
        totalCents,
      });
    } catch (err) {
      next(err);
    }
  },
);

// Confirm booking & generate tickets
ordersRouter.post(
  '/confirm',
  requireAuth,
  validateBody(ConfirmOrderSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { eventId, seatIds, showId, idempotencyKey, promoCode } = req.body;
      const userId = req.user!.userId;

      const result = await createAndConfirmBooking({
        eventId,
        seatIds,
        userId,
        showId,
        idempotencyKey,
        promoCode,
      });

      redisConnection.del('cache:events:published').catch(() => null);

      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  }
);

// cap QR cache size so memory doesn't grow forever in long-running processes
const QR_CACHE_MAX = 500;
const qrCache = new Map<string, string>();

async function getOrGenerateQrDataUrl(qrToken: string): Promise<string> {
  const cached = qrCache.get(qrToken);
  if (cached) {
    // refresh recency
    qrCache.delete(qrToken);
    qrCache.set(qrToken, cached);
    return cached;
  }

  const dataUrl = await qrcode.toDataURL(qrToken, { width: 220, margin: 1 });
  qrCache.set(qrToken, dataUrl);
  if (qrCache.size > QR_CACHE_MAX) {
    const oldest = qrCache.keys().next().value;
    if (oldest !== undefined) qrCache.delete(oldest);
  }
  return dataUrl;
}

// Get the tickets I hold right now, grouped by the order they came from (supports optional ?limit=&offset=).
// That includes tickets other people sent me, and leaves out the ones I sent away.
ordersRouter.get('/my-tickets', requireAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = req.user!.userId;
    const { limit, offset } = parsePagination(req.query as Record<string, unknown>);

    const tickets = await prisma.ticket.findMany({
      where: { ownerId: userId, order: { status: 'CONFIRMED' } },
      include: {
        order: {
          include: {
            event: { include: { venue: true } },
            show: true,
            promoCode: { select: { code: true } },
          },
        },
        eventSeat: { include: { seat: true } },
        transfers: {
          where: { status: { in: [TransferStatus.PENDING, TransferStatus.ACCEPTED] } },
          orderBy: { createdAt: 'desc' },
          include: { fromUser: { select: { email: true } } },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    const now = Date.now();
    const groups = new Map<string, any>();

    for (const t of tickets) {
      const order = t.order;
      const event = order.event;
      const pending = t.transfers.find((x) => x.status === TransferStatus.PENDING);
      const lastAccepted = t.transfers.find((x) => x.status === TransferStatus.ACCEPTED);
      const startsAt = (order.show?.startsAt ?? event.startsAt).getTime();

      const canTransfer =
        !t.checkedInAt &&
        !pending &&
        event.status === 'PUBLISHED' &&
        startsAt > now &&
        t.transfers.length < MAX_TRANSFERS_PER_TICKET;

      // live QR events and tickets waiting to be transferred never get a fixed QR
      const hideFixedQr = event.secureQr || !!pending;

      const ticket = {
        id: t.id,
        qrToken: hideFixedQr ? null : t.qrToken,
        qrDataUrl: hideFixedQr ? null : await getOrGenerateQrDataUrl(t.qrToken),
        liveQr: event.secureQr && !pending,
        checkedInAt: t.checkedInAt,
        seat: t.eventSeat.seat,
        price: t.eventSeat.price,
        canTransfer,
        pendingTransfer: pending ? { toEmail: pending.toEmail } : null,
        receivedFrom: order.userId !== userId && lastAccepted ? lastAccepted.fromUser.email : null,
      };

      let group = groups.get(order.id);
      if (!group) {
        group = {
          id: order.id,
          totalCents: 0,
          discountCents: order.userId === userId ? order.discountCents : 0,
          promoCode: order.userId === userId ? order.promoCode?.code ?? null : null,
          createdAt: order.createdAt,
          event,
          show: order.show ? { id: order.show.id, startsAt: order.show.startsAt } : null,
          receivedFromOthers: order.userId !== userId,
          tickets: [],
        };
        groups.set(order.id, group);
      }
      group.totalCents += t.eventSeat.price;
      group.tickets.push(ticket);
    }

    for (const group of groups.values()) {
      if (!group.receivedFromOthers && group.discountCents > 0) {
        group.totalCents = Math.max(0, group.totalCents - group.discountCents);
      }
    }

    const allOrders = [...groups.values()];
    const orders = limit !== undefined ? allOrders.slice(offset, offset + limit) : allOrders;

    res.status(200).json({
      orders,
      ...(limit !== undefined
        ? {
            pagination: {
              total: allOrders.length,
              limit,
              offset,
              hasMore: offset + orders.length < allOrders.length,
            },
          }
        : {}),
    });
  } catch (err) {
    next(err);
  }
});
