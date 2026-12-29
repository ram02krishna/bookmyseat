import crypto from 'crypto';
import { Router, Request, Response, NextFunction } from 'express';
import { prisma } from '../db';
import { config } from '../config';
import { validateBody } from '../middleware/validate';
import {
  CreateEventSchema,
  UpdateEventSchema,
  InviteSchema,
  CreateShowSchema,
  UpdateShowSchema,
  DuplicateEventSchema,
  CreatePromoCodeSchema,
  UpdatePromoCodeSchema,
  PRICING_TIERS,
} from '@repo/shared';
import { requireAuth, requireRole, requireOwner } from '../middleware/auth';
import { AppError } from '../errors';
import { Prisma, Role, SeatStatus, TransferStatus } from '@prisma/client';
import { redisConnection } from '../redis';
import { broadcastEventUpdated, broadcastEventDeleted } from '../socket';
import { sendEventUpdatedEmail, sendInviteEmail } from '../services/email.service';
import { assertOwner, createEvent, duplicateEvent, getEventForEdit, updateEvent, deleteEvent, createShow, updateShow, deleteShow } from '../services/eventManagement.service';
import { toCsv } from '../services/csv.service';
import { logger } from '../logger';

export const organizerRouter = Router();

// Require organizer role for all routes in this router
organizerRouter.use(requireAuth, requireRole([Role.ORGANIZER]));

// Create an event. The organizer chooses the seat capacity; the seat map is generated from it.
organizerRouter.post(
  '/events',
  validateBody(CreateEventSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { event, seatsCount, seatsPerRow, tierCounts } = await createEvent(req.body, req.user!.userId);

      redisConnection.del('cache:events:published').catch(() => null);

      res.status(201).json({ event, seatsCount, seatsPerRow, tierCounts });
    } catch (err) {
      next(err);
    }
  }
);

// Current settings of one of the organizer's own events (pre-fills the edit form)
organizerRouter.get('/events/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.status(200).json(await getEventForEdit(req.params.id as string, req.user!.userId));
  } catch (err) {
    next(err);
  }
});

// Edit an event. Ownership is enforced here and again inside the transaction.
organizerRouter.put(
  '/events/:id',
  validateBody(UpdateEventSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const eventId = req.params.id as string;
      const { notify, ...result } = await updateEvent(eventId, req.user!.userId, req.body);

      redisConnection.del('cache:events:published').catch(() => null);
      broadcastEventUpdated(eventId);

      if (notify) {
        for (const toEmail of notify.emails) {
          sendEventUpdatedEmail({
            toEmail,
            eventTitle: notify.title,
            startsAt: notify.startsAt,
            venueName: notify.venueName,
            location: notify.location,
            changes: notify.changes,
          }).catch((err) => logger.error(err, 'Failed to send event update email'));
        }
      }

      res.status(200).json({ ...result, notifiedCustomers: notify?.emails.length ?? 0 });
    } catch (err) {
      next(err);
    }
  }
);

// Delete an event. Only the owner organizer may delete their own event.
organizerRouter.delete('/events/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const eventId = req.params.id as string;
    const result = await deleteEvent(eventId, req.user!.userId);

    redisConnection.del('cache:events:published').catch(() => null);
    broadcastEventDeleted(eventId);

    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
});

// Add a show timing for an event
organizerRouter.post(
  '/events/:id/shows',
  validateBody(CreateShowSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const eventId = req.params.id as string;
      const show = await createShow(eventId, req.user!.userId, req.body);

      redisConnection.del('cache:events:published').catch(() => null);
      broadcastEventUpdated(eventId);

      res.status(201).json({ show });
    } catch (err) {
      next(err);
    }
  }
);

// Edit an individual show timing
organizerRouter.put(
  '/events/:id/shows/:showId',
  validateBody(UpdateShowSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { id: eventId, showId } = req.params;
      const { show, notify } = await updateShow(eventId as string, showId as string, req.user!.userId, req.body);

      redisConnection.del('cache:events:published').catch(() => null);
      broadcastEventUpdated(eventId as string);

      if (notify) {
        for (const toEmail of notify.emails) {
          sendEventUpdatedEmail({
            toEmail,
            eventTitle: notify.title,
            startsAt: notify.startsAt,
            venueName: notify.venueName,
            location: notify.location,
            changes: notify.changes,
          }).catch((err) => logger.error(err, 'Failed to send showtime update email'));
        }
      }

      res.status(200).json({ show, notifiedCustomers: notify?.emails.length ?? 0 });
    } catch (err) {
      next(err);
    }
  }
);

// Remove an individual show timing
organizerRouter.delete(
  '/events/:id/shows/:showId',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { id: eventId, showId } = req.params;
      const result = await deleteShow(eventId as string, showId as string, req.user!.userId);

      redisConnection.del('cache:events:published').catch(() => null);
      broadcastEventUpdated(eventId as string);

      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  }
);

// Copy one of my events to a new date. The copy has the same seat map, prices and showtimes, with every seat free.
organizerRouter.post(
  '/events/:id/duplicate',
  validateBody(DuplicateEventSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const event = await duplicateEvent(req.params.id as string, req.user!.userId, req.body);

      redisConnection.del('cache:events:published').catch(() => null);

      res.status(201).json({ event });
    } catch (err) {
      next(err);
    }
  }
);

// India time is UTC+5:30 all year, so a fixed offset is enough for grouping sales by day
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const istDay = (ms: number) => new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);
const istDateTime = (d: Date | null) => (d ? new Date(d.getTime() + IST_OFFSET_MS).toISOString().replace('T', ' ').slice(0, 16) : '');

// Sales over time and revenue by tier, for all of my events or just one (?eventId=)
organizerRouter.get('/analytics', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const organizerId = req.user!.userId;
    const days = [7, 30, 90, 365].includes(Number(req.query.days)) ? Number(req.query.days) : 30;
    const eventId = typeof req.query.eventId === 'string' && req.query.eventId ? req.query.eventId : undefined;

    if (eventId) {
      const owned = await prisma.event.findUnique({ where: { id: eventId }, select: { organizerId: true } });
      assertOwner(owned, organizerId);
    }

    // one entry per day, so days without sales show up as zero
    const dayList: string[] = [];
    for (let i = days - 1; i >= 0; i--) dayList.push(istDay(Date.now() - i * 24 * 60 * 60 * 1000));
    const since = new Date(`${dayList[0]}T00:00:00+05:30`).toISOString();

    const eventFilter = eventId ? Prisma.sql`AND e."id" = ${eventId}` : Prisma.empty;

    const perDay = await prisma.$queryRaw<Array<{ day: string; tickets: bigint; revenue: bigint }>>`
      WITH ranked_sales AS (
        SELECT o."id" AS "orderId", o."createdAt", o."discountCents",
               t."id", es."price",
               ROW_NUMBER() OVER (PARTITION BY o."id" ORDER BY t."createdAt", t."id") AS rn
        FROM "Ticket" t
        JOIN "Order" o ON o."id" = t."orderId"
        JOIN "EventSeat" es ON es."id" = t."eventSeatId"
        JOIN "Event" e ON e."id" = o."eventId"
        WHERE o."status" = 'CONFIRMED'::"OrderStatus"
          AND e."organizerId" = ${organizerId}
          AND o."createdAt" >= (${since}::timestamptz AT TIME ZONE 'UTC')
          ${eventFilter}
      )
      SELECT to_char(("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS day,
             COUNT("id") AS tickets,
             COALESCE(SUM("price" - CASE WHEN rn = 1 THEN "discountCents" ELSE 0 END), 0) AS revenue
      FROM ranked_sales
      GROUP BY 1
    `;

    const perTier = await prisma.$queryRaw<Array<{ tier: string; tickets: bigint; revenue: bigint }>>`
      WITH ranked_sales AS (
        SELECT o."id" AS "orderId", o."discountCents", t."id", es."price", s."tier",
               ROW_NUMBER() OVER (PARTITION BY o."id" ORDER BY t."createdAt", t."id") AS rn
        FROM "Ticket" t
        JOIN "Order" o ON o."id" = t."orderId"
        JOIN "EventSeat" es ON es."id" = t."eventSeatId"
        JOIN "Seat" s ON s."id" = es."seatId"
        JOIN "Event" e ON e."id" = o."eventId"
        WHERE o."status" = 'CONFIRMED'::"OrderStatus"
          AND e."organizerId" = ${organizerId}
          AND o."createdAt" >= (${since}::timestamptz AT TIME ZONE 'UTC')
          ${eventFilter}
      )
      SELECT "tier",
             COUNT("id") AS tickets,
             COALESCE(SUM("price" - CASE WHEN rn = 1 THEN "discountCents" ELSE 0 END), 0) AS revenue
      FROM ranked_sales
      GROUP BY "tier"
    `;

    const byDay = new Map(perDay.map((r) => [r.day, r]));
    const salesOverTime = dayList.map((date) => ({
      date,
      tickets: Number(byDay.get(date)?.tickets ?? 0),
      revenueCents: Number(byDay.get(date)?.revenue ?? 0),
    }));

    const byTier = new Map(perTier.map((r) => [r.tier, r]));
    const tierNames = [...PRICING_TIERS, ...perTier.map((r) => r.tier).filter((t) => !(PRICING_TIERS as readonly string[]).includes(t))];
    const revenueByTier = tierNames.map((tier) => ({
      tier,
      tickets: Number(byTier.get(tier)?.tickets ?? 0),
      revenueCents: Number(byTier.get(tier)?.revenue ?? 0),
    }));

    res.status(200).json({
      range: { days, from: dayList[0], to: dayList[dayList.length - 1] },
      eventId: eventId ?? null,
      totals: {
        tickets: salesOverTime.reduce((sum, d) => sum + d.tickets, 0),
        revenueCents: salesOverTime.reduce((sum, d) => sum + d.revenueCents, 0),
      },
      salesOverTime,
      revenueByTier,
    });
  } catch (err) {
    next(err);
  }
});

// Attendee list of one event as a CSV file
organizerRouter.get('/events/:id/attendees.csv', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const eventId = req.params.id as string;
    const event = await prisma.event.findUnique({ where: { id: eventId }, select: { title: true, organizerId: true } });
    assertOwner(event, req.user!.userId);

    const tickets = await prisma.ticket.findMany({
      where: { eventSeat: { eventId }, order: { status: 'CONFIRMED' } },
      include: {
        owner: { select: { email: true } },
        order: { include: { user: { select: { email: true } }, show: true } },
        eventSeat: { include: { seat: true } },
        transfers: { where: { status: { in: [TransferStatus.PENDING, TransferStatus.ACCEPTED] } } },
      },
    });

    const startOf = (t: (typeof tickets)[number]) => t.order.show?.startsAt.getTime() ?? 0;
    const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });
    tickets.sort(
      (a, b) =>
        startOf(a) - startOf(b) ||
        natural(a.eventSeat.seat.section, b.eventSeat.seat.section) ||
        natural(a.eventSeat.seat.row, b.eventSeat.seat.row) ||
        a.eventSeat.seat.number - b.eventSeat.seat.number
    );

    const rows: Array<Array<string | number | null>> = [
      [
        'Ticket ID',
        'Attendee email',
        'Bought by',
        'Transfers',
        'Transfer waiting for',
        'Showtime (IST)',
        'Section',
        'Row',
        'Seat',
        'Tier',
        'Price (INR)',
        'Bought at (IST)',
        'Order ID',
        'Checked in',
        'Checked in at (IST)',
      ],
    ];
    for (const t of tickets) {
      rows.push([
        t.id,
        t.owner.email,
        t.order.user.email,
        t.transfers.filter((x) => x.status === TransferStatus.ACCEPTED).length,
        t.transfers.find((x) => x.status === TransferStatus.PENDING)?.toEmail ?? '',
        istDateTime(t.order.show?.startsAt ?? null),
        t.eventSeat.seat.section,
        t.eventSeat.seat.row,
        t.eventSeat.seat.number,
        t.eventSeat.seat.tier,
        (t.eventSeat.price / 100).toFixed(2),
        istDateTime(t.order.createdAt),
        t.order.id,
        t.checkedInAt ? 'Yes' : 'No',
        istDateTime(t.checkedInAt),
      ]);
    }

    const slug = event.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'event';
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="attendees-${slug}.csv"`,
      'Cache-Control': 'no-store',
    });
    res.status(200).send(toCsv(rows));
  } catch (err) {
    next(err);
  }
});

// Overview stats for organizer dashboard
organizerRouter.get('/stats', async (req: Request, res: Response, next: NextFunction) => {
  try {
    // scope dashboard stats to this organizer's own events
    const organizerId = req.user!.userId;
    const totalEvents = await prisma.event.count({ where: { organizerId } });
    const totalVenues = (
      await prisma.event.findMany({ where: { organizerId }, select: { venueId: true }, distinct: ['venueId'] })
    ).length;
    const totalTicketsSold = await prisma.ticket.count({ where: { eventSeat: { event: { organizerId } } } });
    const revenueAgg = await prisma.order.aggregate({
      where: { status: 'CONFIRMED', event: { organizerId } },
      _sum: { totalCents: true },
    });
    const totalRevenueCents = revenueAgg._sum.totalCents || 0;

    const totalSeats = await prisma.eventSeat.count({ where: { event: { organizerId } } });
    const overallOccupancyRate = totalSeats > 0 ? Math.round((totalTicketsSold / totalSeats) * 100) : 0;

    const events = await prisma.event.findMany({
      where: { organizerId },
      include: {
        venue: { select: { name: true, layout: true } },
        shows: { orderBy: { startsAt: 'asc' } },
      },
      orderBy: { startsAt: 'asc' },
    });
    const ownedIds = events.map((e) => e.id);

    // aggregate in SQL (expired holds count as open)
    const seatStats = await prisma.$queryRaw<
      Array<{ eventId: string; total: bigint; sold: bigint; held: bigint; revenue: bigint | null }>
    >`
      SELECT "eventId",
             COUNT(*) AS total,
             COUNT(*) FILTER (WHERE status = 'SOLD'::"SeatStatus") AS sold,
             COUNT(*) FILTER (WHERE status = 'HELD'::"SeatStatus" AND "holdExpiresAt" >= NOW()) AS held,
             SUM(price) FILTER (WHERE status = 'SOLD'::"SeatStatus") AS revenue
      FROM "EventSeat"
      WHERE "eventId" IN (${ownedIds.length ? Prisma.join(ownedIds) : Prisma.sql`NULL`})
      GROUP BY "eventId"
    `;
    const statsByEvent = new Map(seatStats.map((r) => [r.eventId, r]));

    const orderRevStats = ownedIds.length
      ? await prisma.$queryRaw<Array<{ eventId: string; revenue: bigint | null }>>`
          SELECT "eventId", COALESCE(SUM("totalCents"), 0) AS revenue
          FROM "Order"
          WHERE status = 'CONFIRMED'::"OrderStatus"
            AND "eventId" IN (${Prisma.join(ownedIds)})
          GROUP BY "eventId"
        `
      : [];
    const revenueByEvent = new Map(orderRevStats.map((r) => [r.eventId, Number(r.revenue ?? 0)]));

    const eventStats = events.map((ev) => {
      const st = statsByEvent.get(ev.id);
      const total = Number(st?.total ?? 0);
      const sold = Number(st?.sold ?? 0);
      const held = Number(st?.held ?? 0);
      const occupancyRate = total > 0 ? Math.round((sold / total) * 100) : 0;
      const effectiveStartsAt = ev.shows && ev.shows.length > 0 ? ev.shows[0]!.startsAt : ev.startsAt;

      return {
        id: ev.id,
        title: ev.title,
        startsAt: effectiveStartsAt,
        venueName: ev.venue.name,
        venueType: (ev.venue.layout as any)?.type || 'THEATER_DOLBY',
        location: ev.location,
        totalSeats: total,
        soldSeats: sold,
        heldSeats: held,
        availableSeats: total - sold - held,
        occupancyRate,
        revenueCents: revenueByEvent.get(ev.id) ?? Number(st?.revenue ?? 0),
      };
    });

    eventStats.sort((a, b) => new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime());

    const recentOrders = await prisma.order.findMany({
      where: { status: 'CONFIRMED', event: { organizerId } },
      include: {
        user: { select: { email: true } },
        event: { select: { title: true } },
        tickets: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 8,
    });

    res.status(200).json({
      summary: {
        totalEvents,
        totalVenues,
        totalTicketsSold,
        totalRevenueCents,
        totalSeats,
        overallOccupancyRate,
      },
      events: eventStats,
      recentOrders: recentOrders.map((o) => ({
        id: o.id,
        userEmail: o.user.email,
        eventTitle: o.event.title,
        ticketCount: o.tickets.length,
        totalCents: o.totalCents,
        createdAt: o.createdAt,
      })),
    });
  } catch (err) {
    next(err);
  }
});

// Detailed stats for a single event
organizerRouter.get('/events/:id/stats', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const eventId = req.params.id as string;
    const event = await prisma.event.findUnique({
      where: { id: eventId },
      include: {
        venue: true,
        eventSeats: {
          include: {
            seat: true,
            ticket: true,
          },
        },
      },
    });

    assertOwner(event, req.user!.userId);

    const totalSeats = event.eventSeats.length;
    const sold = event.eventSeats.filter((s) => s.status === SeatStatus.SOLD).length;
    const nowMs = Date.now();
    const isLiveHold = (es: { status: SeatStatus; holdExpiresAt: Date | null }) =>
      es.status === SeatStatus.HELD && !!es.holdExpiresAt && es.holdExpiresAt.getTime() >= nowMs;
    const held = event.eventSeats.filter(isLiveHold).length;
    const available = totalSeats - sold - held;
    const confirmedRevenueAgg = await prisma.order.aggregate({
      where: { eventId, status: 'CONFIRMED' },
      _sum: { totalCents: true },
    });
    const revenueCents = confirmedRevenueAgg._sum.totalCents ?? 0;
    const occupancyRate = totalSeats > 0 ? Math.round((sold / totalSeats) * 100) : 0;

    // Check-in counts
    const tickets = event.eventSeats
      .map((es) => es.ticket)
      .filter((t): t is NonNullable<typeof t> => t !== null && t !== undefined);
    const totalTickets = tickets.length;
    const checkedInCount = tickets.filter((t) => t.checkedInAt !== null).length;
    const checkInRate = totalTickets > 0 ? Math.round((checkedInCount / totalTickets) * 100) : 0;

    // Tier breakdown
    const tierMap = new Map<
      string,
      { total: number; sold: number; held: number; available: number; price: number; revenue: number }
    >();

    for (const es of event.eventSeats) {
      const tier = es.seat.tier;
      if (!tierMap.has(tier)) {
        tierMap.set(tier, { total: 0, sold: 0, held: 0, available: 0, price: es.price, revenue: 0 });
      }
      const item = tierMap.get(tier)!;
      item.total += 1;
      if (es.status === SeatStatus.SOLD) {
        item.sold += 1;
        item.revenue += es.price;
      } else if (isLiveHold(es)) {
        item.held += 1;
      } else {
        item.available += 1;
      }
    }

    const tiers = Array.from(tierMap.entries()).map(([tier, stats]) => ({
      tier,
      ...stats,
      occupancyRate: stats.total > 0 ? Math.round((stats.sold / stats.total) * 100) : 0,
    }));

    // Recent orders for this event
    const recentOrders = await prisma.order.findMany({
      where: { eventId, status: 'CONFIRMED' },
      include: {
        user: { select: { email: true } },
        tickets: {
          include: {
            eventSeat: {
              include: { seat: true },
            },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 10,
    });

    // Show breakdown if any — reuse already-loaded eventSeats and use confirmed order revenue
    const [shows, orderRevByShow] = await Promise.all([
      prisma.show.findMany({
        where: { eventId },
        orderBy: { startsAt: 'asc' },
      }),
      prisma.order.groupBy({
        by: ['showId'],
        where: { eventId, status: 'CONFIRMED', showId: { not: null } },
        _sum: { totalCents: true },
      }),
    ]);
    const showRevenueMap = new Map(orderRevByShow.map((r) => [r.showId!, r._sum.totalCents ?? 0]));
    const seatsByShow = new Map<string, typeof event.eventSeats>();
    for (const es of event.eventSeats) {
      if (!es.showId) continue;
      const list = seatsByShow.get(es.showId);
      if (list) list.push(es);
      else seatsByShow.set(es.showId, [es]);
    }
    const showStats = shows.map((s) => {
      const seats = seatsByShow.get(s.id) ?? [];
      const sTotal = seats.length;
      const sSold = seats.filter((es) => es.status === SeatStatus.SOLD).length;
      const sHeld = seats.filter(isLiveHold).length;
      const sRevenue = showRevenueMap.get(s.id) ?? 0;
      return {
        id: s.id,
        startsAt: s.startsAt,
        pricing: s.pricing,
        totalSeats: sTotal,
        soldSeats: sSold,
        heldSeats: sHeld,
        availableSeats: sTotal - sSold - sHeld,
        occupancyRate: sTotal > 0 ? Math.round((sSold / sTotal) * 100) : 0,
        revenueCents: sRevenue,
      };
    });

    res.status(200).json({
      event: {
        id: event.id,
        title: event.title,
        description: event.description,
        location: event.location,
        imageUrl: event.imageUrl,
        trailerUrl: event.trailerUrl,
        startsAt: event.startsAt,
        venueName: event.venue.name,
        venueType: (event.venue.layout as any)?.type || 'THEATER_DOLBY',
      },
      overview: {
        totalSeats,
        soldSeats: sold,
        heldSeats: held,
        availableSeats: available,
        occupancyRate,
        revenueCents,
      },
      checkIn: {
        totalTickets,
        checkedInCount,
        checkInRate,
      },
      tiers,
      shows: showStats,
      recentOrders: recentOrders.map((o) => ({
        id: o.id,
        userEmail: o.user.email,
        totalCents: o.totalCents,
        createdAt: o.createdAt,
        seats: o.tickets.map((t) => `${t.eventSeat.seat.row}${t.eventSeat.seat.number}`),
      })),
    });
  } catch (err) {
    next(err);
  }
});

const INVITE_DAYS = 7;

// pending = not used yet and not expired
function pendingInvites(where: Prisma.InviteWhereInput) {
  return prisma.invite.findMany({
    where: { ...where, usedAt: null, expiresAt: { gt: new Date() } },
    select: { id: true, email: true, role: true, expiresAt: true, createdAt: true },
    orderBy: { createdAt: 'desc' },
  });
}

// saves an invite and sends the email. Shared by the staff and organizer invite routes
async function createInvite(email: string, role: Role, invitedBy: { id: string; email: string }) {
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing && existing.role !== Role.CUSTOMER) {
    throw new AppError(409, 'This person already has a staff or organizer role');
  }

  const alreadyInvited = await prisma.invite.findFirst({
    where: { email, role, invitedById: invitedBy.id, usedAt: null, expiresAt: { gt: new Date() } },
  });
  if (alreadyInvited) {
    throw new AppError(409, 'An invite for this email is already waiting');
  }

  const invite = await prisma.invite.create({
    data: {
      email,
      role,
      invitedById: invitedBy.id,
      expiresAt: new Date(Date.now() + INVITE_DAYS * 24 * 60 * 60 * 1000),
    },
    select: { id: true, email: true, role: true, expiresAt: true, createdAt: true },
  });

  sendInviteEmail({
    toEmail: email,
    role: role === Role.ORGANIZER ? 'ORGANIZER' : 'STAFF',
    invitedByEmail: invitedBy.email,
  }).catch((err) => logger.error(err, 'Error in sendInviteEmail'));

  return invite;
}

// List my staff and the invites that are still waiting
organizerRouter.get('/staff', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const myId = req.user!.userId;

    const staff = await prisma.user.findMany({
      where: { role: Role.STAFF, staffOfId: myId },
      select: { id: true, email: true, role: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
    });
    const invites = await pendingInvites({ role: Role.STAFF, invitedById: myId });

    res.status(200).json({ staff, invites });
  } catch (err) {
    next(err);
  }
});

// Invite someone as gate staff. They get the role when they sign in with this email.
organizerRouter.post(
  '/staff',
  validateBody(InviteSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const email = String(req.body.email).trim().toLowerCase();
      const invite = await createInvite(email, Role.STAFF, { id: req.user!.userId, email: req.user!.email });
      res.status(201).json({ message: 'Staff invite created', invite });
    } catch (err) {
      next(err);
    }
  }
);

// Take scanner access away. The account stays as a normal customer so their own tickets are not lost.
organizerRouter.delete(
  '/staff/:id',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = String(req.params.id);

      const staffUser = await prisma.user.findFirst({
        where: { id, role: Role.STAFF, staffOfId: req.user!.userId },
      });

      if (!staffUser) {
        return next(new AppError(404, 'Staff account not found'));
      }

      await prisma.user.update({
        where: { id },
        data: { role: Role.CUSTOMER, staffOfId: null },
      });

      res.status(200).json({ message: 'Staff access removed' });
    } catch (err) {
      next(err);
    }
  }
);

// Cancel an invite that has not been used yet
organizerRouter.delete(
  '/staff/invites/:id',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { count } = await prisma.invite.deleteMany({
        where: { id: String(req.params.id), role: Role.STAFF, invitedById: req.user!.userId, usedAt: null },
      });
      if (count === 0) {
        return next(new AppError(404, 'Invite not found'));
      }
      res.status(200).json({ message: 'Invite cancelled' });
    } catch (err) {
      next(err);
    }
  }
);

// ---- owner only: who is allowed to be an organizer ----

// List organizers and the organizer invites that are still waiting
organizerRouter.get('/organizers', requireOwner, async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const organizers = await prisma.user.findMany({
      where: { role: Role.ORGANIZER },
      select: { id: true, email: true, createdAt: true },
      orderBy: { createdAt: 'asc' },
    });
    const invites = await pendingInvites({ role: Role.ORGANIZER });

    res.status(200).json({ organizers, invites });
  } catch (err) {
    next(err);
  }
});

// Invite a new organizer. They get the role when they sign in with this email.
organizerRouter.post(
  '/organizers/invite',
  requireOwner,
  validateBody(InviteSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const email = String(req.body.email).trim().toLowerCase();
      const invite = await createInvite(email, Role.ORGANIZER, { id: req.user!.userId, email: req.user!.email });
      res.status(201).json({ message: 'Organizer invite created', invite });
    } catch (err) {
      next(err);
    }
  }
);

organizerRouter.delete(
  '/organizers/invites/:id',
  requireOwner,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { count } = await prisma.invite.deleteMany({
        where: { id: String(req.params.id), role: Role.ORGANIZER, usedAt: null },
      });
      if (count === 0) {
        return next(new AppError(404, 'Invite not found'));
      }
      res.status(200).json({ message: 'Invite cancelled' });
    } catch (err) {
      next(err);
    }
  }
);

// ---- promo / discount codes ----

organizerRouter.get('/promos', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const promos = await prisma.promoCode.findMany({
      where: { organizerId: req.user!.userId },
      include: { event: { select: { id: true, title: true } } },
      orderBy: { createdAt: 'desc' },
    });
    res.status(200).json({ promos });
  } catch (err) {
    next(err);
  }
});

organizerRouter.post(
  '/promos',
  validateBody(CreatePromoCodeSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const organizerId = req.user!.userId;
      const { code, discountType, discountValue, maxDiscountCents, minOrderCents, maxUses, eventId, expiresAt } =
        req.body;

      if (eventId) {
        const owned = await prisma.event.findFirst({
          where: { id: eventId, organizerId },
          select: { id: true },
        });
        if (!owned) {
          return next(new AppError(404, 'Event not found'));
        }
      }

      if (expiresAt && new Date(expiresAt).getTime() <= Date.now()) {
        return next(new AppError(400, 'Expiry date must be in the future'));
      }

      try {
        const promo = await prisma.promoCode.create({
          data: {
            organizerId,
            eventId: eventId || null,
            code,
            discountType,
            discountValue,
            maxDiscountCents: maxDiscountCents ?? null,
            minOrderCents,
            maxUses: maxUses ?? null,
            expiresAt: expiresAt ? new Date(expiresAt) : null,
          },
          include: { event: { select: { id: true, title: true } } },
        });
        res.status(201).json({ promo });
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          return next(new AppError(409, `Promo code ${code} already exists`));
        }
        throw err;
      }
    } catch (err) {
      next(err);
    }
  },
);

organizerRouter.patch(
  '/promos/:id',
  validateBody(UpdatePromoCodeSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = String(req.params.id);
      const updated = await prisma.promoCode.updateMany({
        where: { id, organizerId: req.user!.userId },
        data: { isActive: req.body.isActive },
      });
      if (updated.count === 0) {
        return next(new AppError(404, 'Promo code not found'));
      }
      res.status(200).json({ message: 'Promo code updated' });
    } catch (err) {
      next(err);
    }
  },
);

organizerRouter.delete('/promos/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { count } = await prisma.promoCode.deleteMany({
      where: { id: String(req.params.id), organizerId: req.user!.userId },
    });
    if (count === 0) {
      return next(new AppError(404, 'Promo code not found'));
    }
    res.status(200).json({ message: 'Promo code deleted' });
  } catch (err) {
    next(err);
  }
});

// ---- direct Cloudinary poster uploads ----

organizerRouter.get('/uploads/cloudinary-status', (_req: Request, res: Response) => {
  const configured = Boolean(
    config.CLOUDINARY_CLOUD_NAME && config.CLOUDINARY_API_KEY && config.CLOUDINARY_API_SECRET,
  );
  res.status(200).json({ configured });
});

organizerRouter.post('/uploads/poster-signature', (_req: Request, res: Response, next: NextFunction) => {
  if (!config.CLOUDINARY_CLOUD_NAME || !config.CLOUDINARY_API_KEY || !config.CLOUDINARY_API_SECRET) {
    return next(
      new AppError(
        503,
        'Cloudinary upload is not configured yet. Add CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET to .env, or paste an image URL.',
      ),
    );
  }

  const timestamp = Math.floor(Date.now() / 1000);
  const folder = config.CLOUDINARY_UPLOAD_FOLDER;
  const toSign = `folder=${folder}&timestamp=${timestamp}${config.CLOUDINARY_API_SECRET}`;
  const signature = crypto.createHash('sha1').update(toSign).digest('hex');

  res.status(200).json({
    cloudName: config.CLOUDINARY_CLOUD_NAME,
    apiKey: config.CLOUDINARY_API_KEY,
    timestamp,
    folder,
    signature,
  });
});
