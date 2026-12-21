import crypto from 'crypto';
import { Prisma, TransferStatus } from '@prisma/client';
import { prisma } from '../db';
import { AppError } from '../errors';
import { logger } from '../logger';
import { sendTicketTransferEmail } from './email.service';

// stops a ticket from being passed around forever
export const MAX_TRANSFERS_PER_TICKET = 5;

type Person = { id: string; email: string };

// Give one ticket to another email. The ticket gets a new qrToken, so the old QR (and any copy of it) stops working.
// If that email already has an account the ticket moves right away, otherwise it waits (PENDING)
// until they sign up or sign in with that email.
export async function transferTicket(ticketId: string, from: Person, rawEmail: string) {
  const toEmail = rawEmail.trim().toLowerCase();
  if (toEmail === from.email.toLowerCase()) {
    throw new AppError(400, 'You can’t transfer a ticket to yourself');
  }

  const result = await prisma.$transaction(async (tx) => {
    // lock the ticket row so two transfers of the same ticket can't run together
    await tx.$queryRaw`SELECT id FROM "Ticket" WHERE id = ${ticketId} FOR UPDATE`;

    const ticket = await tx.ticket.findUnique({
      where: { id: ticketId },
      include: {
        order: { select: { status: true } },
        eventSeat: { include: { seat: true, show: true, event: { include: { venue: true } } } },
        transfers: { where: { status: { in: [TransferStatus.PENDING, TransferStatus.ACCEPTED] } } },
      },
    });
    if (!ticket || ticket.ownerId !== from.id || ticket.order.status !== 'CONFIRMED') {
      throw new AppError(404, 'Ticket not found');
    }

    const event = ticket.eventSeat.event;
    const startsAt = ticket.eventSeat.show?.startsAt ?? event.startsAt;

    if (ticket.checkedInAt) throw new AppError(409, 'This ticket has already been used');
    if (event.status === 'CANCELLED') throw new AppError(409, 'This event has been cancelled');
    if (startsAt.getTime() <= Date.now()) throw new AppError(409, 'This event has already started');
    if (ticket.transfers.some((t) => t.status === TransferStatus.PENDING)) {
      throw new AppError(409, 'This ticket already has a transfer waiting. Cancel it first.');
    }
    if (ticket.transfers.length >= MAX_TRANSFERS_PER_TICKET) {
      throw new AppError(409, `A ticket can be transferred at most ${MAX_TRANSFERS_PER_TICKET} times`);
    }

    // new token = the old QR is dead from this moment. Also refuses if the ticket was scanned a moment ago.
    const rotated = await tx.ticket.updateMany({
      where: { id: ticket.id, ownerId: from.id, checkedInAt: null },
      data: { qrToken: crypto.randomUUID() },
    });
    if (rotated.count !== 1) throw new AppError(409, 'This ticket was just used and can’t be transferred');

    const recipient = await tx.user.findUnique({ where: { email: toEmail }, select: { id: true } });

    let status: TransferStatus;
    if (recipient) {
      await tx.ticket.update({ where: { id: ticket.id }, data: { ownerId: recipient.id } });
      await tx.ticketTransfer.create({
        data: {
          ticketId: ticket.id,
          fromUserId: from.id,
          toEmail,
          toUserId: recipient.id,
          status: TransferStatus.ACCEPTED,
          completedAt: new Date(),
        },
      });
      status = TransferStatus.ACCEPTED;
    } else {
      await tx.ticketTransfer.create({
        data: { ticketId: ticket.id, fromUserId: from.id, toEmail, status: TransferStatus.PENDING },
      });
      status = TransferStatus.PENDING;
    }

    return {
      status,
      hasAccount: !!recipient,
      eventTitle: event.title,
      startsAt,
      venueName: event.venue.name,
      location: event.location,
      seatLabel: `Row ${ticket.eventSeat.seat.row}, Seat ${ticket.eventSeat.seat.number}`,
      tier: ticket.eventSeat.seat.tier,
    };
  });

  sendTicketTransferEmail({
    toEmail,
    fromEmail: from.email,
    eventTitle: result.eventTitle,
    startsAt: result.startsAt,
    venueName: result.venueName,
    location: result.location,
    seatLabel: result.seatLabel,
    tier: result.tier,
    hasAccount: result.hasAccount,
  }).catch((err) => logger.error(err, 'Error in sendTicketTransferEmail'));

  return { status: result.status, toEmail, hasAccount: result.hasAccount };
}

// The sender changes their mind before the other person signed in. The ticket keeps its new qrToken.
export async function cancelPendingTransfer(ticketId: string, from: Person) {
  const { count } = await prisma.ticketTransfer.updateMany({
    where: { ticketId, fromUserId: from.id, status: TransferStatus.PENDING, ticket: { ownerId: from.id } },
    data: { status: TransferStatus.CANCELLED, completedAt: new Date() },
  });
  if (count === 0) throw new AppError(404, 'No waiting transfer found for this ticket');
}

// Called when someone signs in or signs up: hand over every ticket that was sent to their email.
export async function claimPendingTransfers(user: Person): Promise<number> {
  const pending = await prisma.ticketTransfer.findMany({
    where: { toEmail: user.email.toLowerCase(), status: TransferStatus.PENDING },
  });

  let claimed = 0;
  for (const transfer of pending) {
    await prisma.$transaction(async (tx) => {
      // only one request can win this update, so a ticket is never handed over twice
      const won = await tx.ticketTransfer.updateMany({
        where: { id: transfer.id, status: TransferStatus.PENDING },
        data: { status: TransferStatus.ACCEPTED, toUserId: user.id, completedAt: new Date() },
      });
      if (won.count !== 1) return;
      const ownershipUpdate = await tx.ticket.updateMany({
        where: { id: transfer.ticketId, ownerId: transfer.fromUserId },
        data: { ownerId: user.id },
      });
      if (ownershipUpdate.count !== 1) {
        throw new AppError(409, 'This ticket ownership changed while the transfer was being claimed');
      }
      claimed++;
    });
  }
  return claimed;
}

// emails of everyone who holds a ticket (or is about to receive one) for this event or show
export async function ticketHolderEmails(
  tx: Pick<Prisma.TransactionClient, 'ticket'>,
  where: Prisma.TicketWhereInput
): Promise<string[]> {
  const tickets = await tx.ticket.findMany({
    where: { ...where, order: { status: 'CONFIRMED' } },
    select: {
      owner: { select: { email: true } },
      transfers: { where: { status: TransferStatus.PENDING }, select: { toEmail: true } },
    },
  });

  const emails = new Set<string>();
  for (const t of tickets) {
    emails.add(t.owner.email);
    for (const tr of t.transfers) emails.add(tr.toEmail);
  }
  return [...emails];
}
