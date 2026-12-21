import { Prisma } from '@prisma/client';
import { prisma } from '../db';
import { AppError } from '../errors';
import { scheduleHoldExpiry } from '../jobs/holdExpiry.queue';

const HOLD_DURATION_MS = 5 * 60 * 1000;

export async function holdSeats(params: {
  eventId: string;
  seatIds: string[];
  userId: string;
  showId?: string;
}) {
  const { eventId, seatIds, userId, showId } = params;

  if (seatIds.length === 0) {
    throw new AppError(400, 'Select at least one seat');
  }

  if (seatIds.length > 6) {
    throw new AppError(400, 'Maximum 6 seats per hold');
  }

  // sort seatIds to avoid deadlocks on overlapping concurrent holds
  const sortedIds = [...new Set(seatIds)].sort();

  const event = await prisma.event.findUnique({
    where: { id: eventId },
  });
  if (!event || event.status !== 'PUBLISHED') {
    throw new AppError(404, 'Event not found or not open for booking');
  }

  // cinemas check the chosen show's time since event.startsAt is just the earliest show
  const showCount = await prisma.show.count({ where: { eventId } });
  if (showId) {
    const show = await prisma.show.findUnique({ where: { id: showId }, select: { eventId: true, startsAt: true } });
    if (!show || show.eventId !== eventId) {
      throw new AppError(404, 'Show not found');
    }
    if (show.startsAt.getTime() <= Date.now()) {
      throw new AppError(400, 'This show has already started');
    }
  } else if (showCount > 0) {
    throw new AppError(400, 'Choose a showtime before selecting seats');
  } else if (event.startsAt.getTime() <= Date.now()) {
    throw new AppError(400, 'This event has already started');
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true },
  });
  if (!user) {
    throw new AppError(401, 'User account not found. Please sign in again.');
  }

  const { heldSeats, released, holdExpiresAt } = await prisma.$transaction(async (tx) => {
    // Serialize holds and show/deletion operations at the event level.
    await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM "Event" WHERE id = ${eventId} FOR UPDATE;
    `;

    // lock user row so two parallel requests can't create overlapping holds
    const lockedUser = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE;
    `;
    if (lockedUser.length === 0) {
      throw new AppError(401, 'User account not found. Please sign in again.');
    }

    // compute expiry after acquiring the lock
    const holdExpiresAt = new Date(Date.now() + HOLD_DURATION_MS);

    // one active hold per user — drop anything else they currently hold
    const existingUserHolds = await tx.eventSeat.findMany({
      where: {
        heldByUserId: userId,
        status: 'HELD',
        holdExpiresAt: { gt: new Date() },
      },
      select: { id: true, seatId: true, eventId: true, showId: true },
    });

    // bucket releases by event + show so broadcasts hit the right show room
    const releasedGroups = new Map<string, { eventId: string; showId: string | null; seatIds: string[] }>();

    const seatsToRelease = existingUserHolds.filter(
      (h) =>
        !(
          h.eventId === eventId &&
          (showId ? h.showId === showId : true) &&
          (sortedIds.includes(h.id) || sortedIds.includes(h.seatId))
        ),
    );

    if (seatsToRelease.length > 0) {
      await tx.eventSeat.updateMany({
        where: {
          id: { in: seatsToRelease.map((s) => s.id) },
          heldByUserId: userId,
          status: 'HELD',
        },
        data: {
          status: 'AVAILABLE',
          heldByUserId: null,
          holdExpiresAt: null,
          version: { increment: 1 },
        },
      });
      for (const s of seatsToRelease) {
        const key = `${s.eventId}|${s.showId ?? ''}`;
        const group = releasedGroups.get(key) ?? { eventId: s.eventId, showId: s.showId, seatIds: [] };
        group.seatIds.push(s.seatId);
        releasedGroups.set(key, group);
      }
    }

    // claim seats only if free, expired, or already held by this user
    const updatedRows = await tx.$queryRaw<Array<{ id: string; seatId: string; price: number }>>`
      UPDATE "EventSeat"
      SET 
        status = 'HELD'::"SeatStatus",
        "heldByUserId" = ${userId},
        "holdExpiresAt" = ${holdExpiresAt},
        version = version + 1,
        "updatedAt" = NOW()
      WHERE "eventId" = ${eventId}
        ${showId ? Prisma.sql`AND "showId" = ${showId}` : Prisma.sql``}
        AND ("seatId" IN (${Prisma.join(sortedIds)}) OR id IN (${Prisma.join(sortedIds)}))
        AND (
          status = 'AVAILABLE'::"SeatStatus"
          OR (
            status = 'HELD'::"SeatStatus"
            AND ("holdExpiresAt" < NOW() OR "heldByUserId" = ${userId})
          )
        )
      RETURNING id, "seatId", price;
    `;

    if (updatedRows.length !== sortedIds.length) {
      throw new AppError(409, 'One or more selected seats are no longer available');
    }

    return { heldSeats: updatedRows, released: Array.from(releasedGroups.values()), holdExpiresAt };
  });

  // fire-and-forget expiry job; don't block the request on Redis
  void scheduleHoldExpiry(
    {
      eventId,
      showId,
      seatIds: heldSeats.map((s) => s.seatId),
      userId,
    },
    Math.max(1000, holdExpiresAt.getTime() - Date.now())
  );

  return {
    eventId,
    heldSeats,
    holdExpiresAt,
    released,
  };
}

export async function releaseSeats(params: {
  eventId: string;
  seatIds: string[];
  userId: string;
  showId?: string;
}) {
  const { eventId, seatIds, userId, showId } = params;
  const ids = [...new Set(seatIds)];

  if (ids.length === 0) {
    return { releasedCount: 0, releasedSeatIds: [] as string[] };
  }

  const updatedRows = await prisma.$queryRaw<Array<{ id: string; seatId: string }>>`
    UPDATE "EventSeat"
    SET 
      status = 'AVAILABLE'::"SeatStatus",
      "heldByUserId" = NULL,
      "holdExpiresAt" = NULL,
      version = version + 1,
      "updatedAt" = NOW()
    WHERE "eventId" = ${eventId}
      ${showId ? Prisma.sql`AND "showId" = ${showId}` : Prisma.sql``}
      AND "heldByUserId" = ${userId}
      AND ("seatId" IN (${Prisma.join(ids)}) OR id IN (${Prisma.join(ids)}))
      AND status = 'HELD'::"SeatStatus"
    RETURNING id, "seatId";
  `;

  return { releasedCount: updatedRows.length, releasedSeatIds: updatedRows.map((r) => r.seatId) };
}
