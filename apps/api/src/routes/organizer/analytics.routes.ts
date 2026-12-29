import { Router, Request, Response, NextFunction } from 'express';
import { Prisma, SeatStatus } from '@prisma/client';
import { PRICING_TIERS } from '@repo/shared';
import { prisma } from '../../db';
import { assertOwner } from '../../services/eventManagement.service';

export const organizerAnalyticsRouter = Router();

// India time is UTC+5:30 all year, so a fixed offset is enough for grouping sales by day
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const istDay = (ms: number) => new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);

// Sales over time and revenue by tier, for all of my events or just one (?eventId=)
organizerAnalyticsRouter.get('/analytics', async (req: Request, res: Response, next: NextFunction) => {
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
    const tierNames = [
      ...PRICING_TIERS,
      ...perTier.map((r) => r.tier).filter((t) => !(PRICING_TIERS as readonly string[]).includes(t)),
    ];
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

// Overview stats for organizer dashboard
organizerAnalyticsRouter.get('/stats', async (req: Request, res: Response, next: NextFunction) => {
  try {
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
organizerAnalyticsRouter.get('/events/:id/stats', async (req: Request, res: Response, next: NextFunction) => {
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
