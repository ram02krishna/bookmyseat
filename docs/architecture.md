# Architecture & Concurrency Engine

High-demand ticket sales suffer from extreme contention on shared state:

1. **Double-Booking** — Naive read-then-write checks let concurrent users read "available" and book the same seat.
2. **Deadlocks** — Selecting seats in different orders (`[1, 2]` vs `[2, 1]`) can lock rows in opposite order and deadlock.
3. **Cart Abandonment** — Uncompleted holds stay locked forever without an authoritative expiry scheduler.
4. **Gate Turnstile Race Conditions** — Duplicated QR codes scanned simultaneously at two turnstiles.
5. **Multi-Showtime Consistency** — Cinemas need isolated seat inventories per showtime sorted chronologically.

---

## System Overview

```
                       +---------------------------------------+
                       |          Next.js App Router           |
                       |  - Interactive SVG Seat Map           |
                       |  - Multi-Showtime Cinema Selector     |
                       |  - Server-Authoritative Hold Timer    |
                       |  - Real-Time Socket.IO Client         |
                       |  - Live Rotating QR & Ticket Transfer |
                       |  - Event-Wise Ticket Print Engine     |
                       |  - Organizer Analytics, Promos & CSV  |
                       |  - Staff Camera Turnstile Scanner     |
                       +-------------------+-------------------+
                                           |
                               HTTP / WebSocket (Port 4000)
                                           |
                                           v
                       +---------------------------------------+
                       |           Express API Server          |
                       |  - Zod Input Validation               |
                       |  - JWT Cookie & Google ID Token Auth  |
                       |  - Socket.IO + Redis Adapter          |
                       |  - Resend Email Service (IST Timezone)|
                       |  - Live HMAC QR, Transfers & Promos   |
                       |  - Cinema Scheduler & Cloudinary Sign |
                       +---------+-------------------+---------+
                                 |                   |
               Atomic $queryRaw  |                   | Delayed Jobs
               Row-Level Locks   |                   |
                                 v                   v
            +---------------------------+   +-------------------+
            |        PostgreSQL         |   |   Redis (BullMQ)  |
            |  - EventSeat (Unique idx) |   |  - 5-Min Expiry   |
            |  - Multi-Showtime Show    |   |  - 60s Sweeper    |
            |  - Transfers,Promos,Invite|   |  - Micro-Caching  |
            |  - Atomic UPDATE ...      |   |  - Rate Limiting  |
            +---------------------------+   +-------------------+
```

---

## Concurrency Engine

### 1. Deterministic ordering
Seat IDs are deduplicated and sorted before touching the database to prevent deadlocks:
```ts
const sortedIds = [...new Set(seatIds)].sort();
```
Per-user holds are serialized with `SELECT ... FOR UPDATE` on the `User` row, so two concurrent requests from the same user can never leave them holding seats at two events.

### 2. Atomic conditional seat hold
Instead of read-then-write, holds run as a single conditional `UPDATE` inside a Prisma transaction (`apps/api/src/services/hold.service.ts`):
```sql
UPDATE "EventSeat"
SET status = 'HELD', "heldByUserId" = $user, "holdExpiresAt" = $expires,
    version = version + 1, "updatedAt" = NOW()
WHERE "eventId" = $event
  AND "showId" = $show                       -- only for cinema events
  AND ("seatId" IN ($ids) OR id IN ($ids))
  AND (
    status = 'AVAILABLE'
    OR (status = 'HELD' AND ("holdExpiresAt" < NOW() OR "heldByUserId" = $user))
  )
RETURNING id, "seatId", price;
```
PostgreSQL takes row-level write locks on matching rows so the first concurrent transaction wins and subsequent ones match zero rows for those seats.

### 3. All-or-nothing
If fewer seats are acquired than requested, the transaction throws `409 Conflict` and rolls back so nobody ends up with a partial cart:
```ts
if (updatedRows.length !== sortedIds.length) {
  throw new AppError(409, 'One or more selected seats are no longer available');
}
```

### 4. Hold expiry: BullMQ + DB sweeper
- Each hold schedules a delayed BullMQ job (5 minutes) that conditionally releases still-expired seats and emits `seats:released` over Socket.IO.
- A 60-second periodic DB cleanup job runs the same conditional release for any holds missed during restarts.
- Every read treats an expired hold as available even before cleanup runs.

### 5. Idempotent checkout & atomic promo claims
`POST /api/orders/confirm` accepts an `idempotencyKey` (validated with a request payload hash) and an optional `promoCode`. Replaying the same key returns the original order instead of duplicating it, and promo usage counts (`usedCount < maxUses`) are incremented atomically inside the same transaction as ticket issuance.

### 6. Atomic gate check-in
Two scanners reading the same QR code simultaneously cannot both succeed:
```sql
UPDATE "Ticket"
SET "checkedInAt" = NOW(), "updatedAt" = NOW()
WHERE id = $1 AND "checkedInAt" IS NULL
RETURNING id, "checkedInAt";
```
The loser receives `0` rows and `409 Ticket already used`.

### 7. Atomic rate limiting & horizontal scaling
- Rate limiting uses a Redis Lua script (`EVAL`) to execute `INCR` + `PEXPIRE` atomically, with a bounded in-memory fallback during Redis outages.
- Socket.IO uses `@socket.io/redis-adapter` so room broadcasts span multiple API instances.

---

## Cinema Multi-Showtime System

Cinema events (`THEATER_DOLBY` layout) are scheduled by **showtimes**:
- Each show has its own seat inventory (`AVAILABLE` / `HELD` / `SOLD`) and its own tier prices (`VIP`, `PREMIUM`, `STANDARD`).
- Shows are grouped by date (Today, Tomorrow, then weekday/day/month), sorted chronologically, and default to the next upcoming show.
- Shows display availability badges (*Available*, *Selling fast*, *Sold out*).
- Shows with sold tickets cannot be deleted; moving them requires confirmation and emails ticket holders.

All other venue types (`CONFERENCE_HALL`, `AUDITORIUM`, `ARENA`, `OTHERS`) use a single start time.

---

## Load Testing

The hold endpoint was load-tested with 1,000 concurrent hold requests from 200 virtual users competing for 50 seats, with no duplicate holds, no duplicate tickets, and no 5xx responses (~900 req/s, p95 66 ms). *(The load-test script is not checked into this repository.)*
