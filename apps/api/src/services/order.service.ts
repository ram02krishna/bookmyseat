import crypto from 'crypto';
import qrcode from 'qrcode';
import { Prisma } from '@prisma/client';
import { prisma } from '../db';
import { AppError } from '../errors';
import { logger } from '../logger';
import { broadcastSeatsSold } from '../socket';
import { sendTicketConfirmationEmail } from './email.service';
import { redisConnection } from '../redis';
import { resolvePromoForEvent } from './promo.service';

function bookingRequestHash(params: {
  eventId: string;
  showId?: string;
  seatIds: string[];
  promoCode?: string;
}) {
  const payload = JSON.stringify({
    eventId: params.eventId,
    showId: params.showId ?? null,
    seatIds: [...new Set(params.seatIds)].sort(),
    promoCode: params.promoCode?.trim().toUpperCase() || null,
  });
  return crypto.createHash('sha256').update(payload).digest('hex');
}

// marks held seats SOLD and issues Ticket rows (used by checkout & webhooks)
export async function finalizeOrder(orderId: string, seatIds?: string[]) {
  const finalized = await prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({
      where: { id: orderId },
      include: {
        event: { include: { venue: true } },
        show: true,
        user: true,
        tickets: {
          include: {
            eventSeat: { include: { seat: true } },
          },
        },
      },
    });

    if (!order) {
      throw new AppError(404, 'Order not found');
    }

    if (order.status === 'CONFIRMED') {
      return {
        order,
        show: order.show,
        tickets: order.tickets,
        user: order.user,
        event: order.event,
        alreadyConfirmed: true,
      };
    }

    if (order.status !== 'PENDING') {
      throw new AppError(400, `Cannot finalize order with status ${order.status}`);
    }

    const heldSeats = await tx.eventSeat.findMany({
      where: {
        eventId: order.eventId,
        // scope to the order's show for cinemas
        ...(order.showId ? { showId: order.showId } : {}),
        heldByUserId: order.userId,
        status: 'HELD',
        holdExpiresAt: { gt: new Date() },
        ...(seatIds && seatIds.length > 0
          ? {
              OR: [
                { seatId: { in: seatIds } },
                { id: { in: seatIds } },
              ],
            }
          : {}),
      },
      include: { seat: true },
    });

    if (heldSeats.length === 0) {
      throw new AppError(400, 'No active held seats found to confirm');
    }

    // fail the whole order if any hold lapsed instead of issuing fewer tickets
    if (seatIds && seatIds.length > 0) {
      const requested = new Set(seatIds).size;
      if (heldSeats.length !== requested) {
        throw new AppError(409, 'One or more seat holds expired before confirmation');
      }
    }

    const updateResult = await tx.eventSeat.updateMany({
      where: {
        id: { in: heldSeats.map((s) => s.id) },
        status: 'HELD',
        heldByUserId: order.userId,
        // re-check expiry in the UPDATE too in case it lapsed right before commit
        holdExpiresAt: { gt: new Date() },
      },
      data: {
        status: 'SOLD',
        heldByUserId: null,
        holdExpiresAt: null,
        version: { increment: 1 },
      },
    });

    if (updateResult.count !== heldSeats.length) {
      throw new AppError(409, 'One or more seat holds expired before confirmation');
    }

    // atomically claim promo usage so concurrent checkouts cannot exceed maxUses
    if (order.promoCodeId) {
      const claimed = await tx.$queryRaw<Array<{ id: string }>>`
        UPDATE "PromoCode"
        SET "usedCount" = "usedCount" + 1, "updatedAt" = NOW()
        WHERE id = ${order.promoCodeId}
          AND "isActive" = true
          AND ("expiresAt" IS NULL OR "expiresAt" > NOW())
          AND ("maxUses" IS NULL OR "usedCount" < "maxUses")
        RETURNING id;
      `;
      if (claimed.length === 0) {
        throw new AppError(409, 'This promo code is no longer available or has reached its usage limit');
      }
    }

    const updatedOrder = await tx.order.update({
      where: { id: order.id },
      data: { status: 'CONFIRMED' },
    });

    const createdTickets = await Promise.all(
      heldSeats.map((es) =>
        tx.ticket.create({
          data: {
            orderId: order.id,
            // the buyer holds the ticket until it is transferred
            ownerId: order.userId,
            eventSeatId: es.id,
            qrToken: crypto.randomUUID(),
          },
          include: {
            eventSeat: { include: { seat: true } },
          },
        })
      )
    );

    return {
      order: updatedOrder,
      show: order.show,
      tickets: createdTickets,
      user: order.user,
      event: order.event,
      alreadyConfirmed: false,
    };
  });

  // live QR events never hand out a fixed QR or code, the ticket page asks for a fresh one each time
  const secureQr = finalized.event.secureQr;

  const ticketsWithQRs = await Promise.all(
    finalized.tickets.map(async (t) => {
      const qrDataUrl = secureQr ? null : await qrcode.toDataURL(t.qrToken, { width: 300, margin: 2 });
      return {
        id: t.id,
        orderId: t.orderId,
        eventSeatId: t.eventSeatId,
        qrToken: secureQr ? null : t.qrToken,
        checkedInAt: t.checkedInAt,
        createdAt: t.createdAt,
        seat: t.eventSeat.seat,
        price: t.eventSeat.price,
        qrDataUrl,
      };
    })
  );

  if (!finalized.alreadyConfirmed) {
    broadcastSeatsSold(finalized.order.eventId, {
      seatIds: finalized.tickets.map((t) => t.eventSeat.seatId),
      showId: finalized.order.showId || undefined,
    });

    redisConnection.del('cache:events:published').catch(() => null);

    const emailStartsAt = finalized.show?.startsAt ?? finalized.event.startsAt;

    sendTicketConfirmationEmail({
      toEmail: finalized.user.email,
      orderId: finalized.order.id,
      eventTitle: finalized.event.title,
      startsAt: emailStartsAt,
      venueName: finalized.event.venue.name,
      location: finalized.event.location,
      secureQr,
      tickets: ticketsWithQRs.map((t) => ({
        ticketId: t.id,
        qrToken: t.qrToken ?? undefined,
        seatLabel: `Row ${t.seat.row}, Seat ${t.seat.number}`,
        tier: t.seat.tier,
        priceCents: t.price,
        qrDataUrl: t.qrDataUrl,
      })),
    }).catch((err) => logger.error(err, 'Error in sendTicketConfirmationEmail'));
  }

  return {
    order: finalized.order,
    tickets: ticketsWithQRs,
  };
}

export async function createAndConfirmBooking(params: {
  eventId: string;
  seatIds: string[];
  userId: string;
  showId?: string;
  idempotencyKey?: string;
  promoCode?: string;
}) {
  const { eventId, seatIds, userId, showId, idempotencyKey, promoCode } = params;
  const uniqueSeatIds = [...new Set(seatIds)];
  const idempotencyHash = idempotencyKey
    ? bookingRequestHash({ eventId, showId, seatIds: uniqueSeatIds, promoCode })
    : null;

  if (uniqueSeatIds.length === 0) {
    throw new AppError(400, 'Please select at least one seat');
  }

  if (idempotencyKey) {
    const existingOrder = await prisma.order.findUnique({
      where: { idempotencyKey },
    });

    if (existingOrder) {
      // only replay idempotency keys for the same user and event
      if (existingOrder.userId !== userId || existingOrder.eventId !== eventId) {
        throw new AppError(409, 'This request was already used. Please try again.');
      }
      if (existingOrder.idempotencyHash && existingOrder.idempotencyHash !== idempotencyHash) {
        throw new AppError(409, 'This request key was used with different booking details.');
      }
      if (existingOrder.status === 'CANCELLED') {
        throw new AppError(409, 'This booking attempt failed earlier. Please try again.');
      }
      logger.info(`Idempotent order replay for key ${idempotencyKey}`);
      return finalizeOrder(existingOrder.id, uniqueSeatIds);
    }
  }

  const event = await prisma.event.findUnique({ where: { id: eventId }, select: { status: true, startsAt: true } });
  if (!event || event.status !== 'PUBLISHED') {
    throw new AppError(404, 'Event not found or not open for booking');
  }

  if (showId) {
    const show = await prisma.show.findUnique({ where: { id: showId } });
    if (!show || show.eventId !== eventId) {
      throw new AppError(404, 'Show not found');
    }
    if (show.startsAt.getTime() <= Date.now()) {
      throw new AppError(400, 'This show has already started');
    }
  } else {
    if ((await prisma.show.count({ where: { eventId } })) > 0) {
      throw new AppError(400, 'Choose a showtime before booking');
    }
    if (event.startsAt.getTime() <= Date.now()) {
      throw new AppError(400, 'This event has already started');
    }
  }

  const heldSeats = await prisma.eventSeat.findMany({
    where: {
      eventId,
      ...(showId ? { showId } : {}),
      heldByUserId: userId,
      status: 'HELD',
      holdExpiresAt: { gt: new Date() },
      OR: [
        { seatId: { in: uniqueSeatIds } },
        { id: { in: uniqueSeatIds } },
      ],
    },
  });

  if (heldSeats.length !== uniqueSeatIds.length) {
    throw new AppError(400, 'All seats must be actively held by you before confirming booking');
  }

  const subtotalCents = heldSeats.reduce((sum, s) => sum + s.price, 0);
  let promoCodeId: string | null = null;
  let discountCents = 0;
  let totalCents = subtotalCents;

  if (promoCode && promoCode.trim()) {
    const resolved = await resolvePromoForEvent(eventId, promoCode, subtotalCents);
    promoCodeId = resolved.promo.id;
    discountCents = resolved.discountCents;
    totalCents = resolved.totalCents;
  }

  let order;
  try {
    order = await prisma.order.create({
      data: {
        userId,
        eventId,
        showId: showId || null,
        status: 'PENDING',
        totalCents,
        discountCents,
        promoCodeId,
        idempotencyKey: idempotencyKey || null,
        idempotencyHash,
      },
    });
  } catch (err) {
    // P2002 means a concurrent request with the same key won the race; replay it
    if (idempotencyKey && err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      const winner = await prisma.order.findUnique({ where: { idempotencyKey } });
      if (winner && winner.userId === userId && winner.eventId === eventId && winner.status !== 'CANCELLED') {
        if (winner.idempotencyHash && winner.idempotencyHash !== idempotencyHash) {
          throw new AppError(409, 'This request key was used with different booking details.');
        }
        return finalizeOrder(winner.id, uniqueSeatIds);
      }
      throw new AppError(409, 'This request was already used. Please try again.');
    }
    throw err;
  }

  // mark pending order cancelled on failure so it doesn't stay stuck
  try {
    return await finalizeOrder(order.id, uniqueSeatIds);
  } catch (err) {
    await prisma.order
      .updateMany({ where: { id: order.id, status: 'PENDING' }, data: { status: 'CANCELLED' } })
      .catch((cleanupErr) => logger.error(cleanupErr, 'Failed to cancel unfinished order'));
    throw err;
  }
}
