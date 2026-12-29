import { Router, Request, Response, NextFunction } from 'express';
import { TransferStatus } from '@prisma/client';
import {
  CreateEventSchema,
  UpdateEventSchema,
  CreateShowSchema,
  UpdateShowSchema,
  DuplicateEventSchema,
} from '@repo/shared';
import { prisma } from '../../db';
import { validateBody } from '../../middleware/validate';
import { redisConnection } from '../../redis';
import { broadcastEventUpdated, broadcastEventDeleted } from '../../socket';
import { sendEventUpdatedEmail } from '../../services/email.service';
import {
  assertOwner,
  createEvent,
  duplicateEvent,
  getEventForEdit,
  updateEvent,
  deleteEvent,
  createShow,
  updateShow,
  deleteShow,
} from '../../services/eventManagement.service';
import { toCsv } from '../../services/csv.service';
import { logger } from '../../logger';

export const organizerEventsRouter = Router();

// India time is UTC+5:30 all year, so a fixed offset is enough for CSV formatting
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const istDateTime = (d: Date | null) =>
  d ? new Date(d.getTime() + IST_OFFSET_MS).toISOString().replace('T', ' ').slice(0, 16) : '';

// Create an event. The organizer chooses the seat capacity; the seat map is generated from it.
organizerEventsRouter.post(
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
organizerEventsRouter.get('/events/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.status(200).json(await getEventForEdit(req.params.id as string, req.user!.userId));
  } catch (err) {
    next(err);
  }
});

// Edit an event. Ownership is enforced here and again inside the transaction.
organizerEventsRouter.put(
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
organizerEventsRouter.delete('/events/:id', async (req: Request, res: Response, next: NextFunction) => {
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
organizerEventsRouter.post(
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
organizerEventsRouter.put(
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
organizerEventsRouter.delete(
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
organizerEventsRouter.post(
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

// Attendee list of one event as a CSV file
organizerEventsRouter.get('/events/:id/attendees.csv', async (req: Request, res: Response, next: NextFunction) => {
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
