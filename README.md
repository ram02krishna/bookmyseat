# BookMySeat — Concurrency-Safe Event Ticketing with an Interactive Seat Map

A full-stack, concurrency-safe event ticketing platform (**BookMySeat**) built to handle flash-sale traffic spikes, interactive SVG venue seating, multi-showtime cinema scheduling, and venue gate turnstile check-in with zero double bookings.

Designed and built as a high-performance system showcasing atomic raw-SQL seat holds, real-time WebSocket synchronization, delayed worker queues and cinema multi-showtime management.

---

## The Problem

High-demand ticket sales (concerts, sports, festivals, movie premieres) suffer from a classic distributed systems challenge: **extreme contention on shared state**. 

When thousands of users click the same seat at the exact same millisecond:
1. **Double-Booking**: Naive implementations read seat state, verify availability in application memory, and then write. Under concurrent traffic, multiple users read "available" simultaneously, creating double bookings.
2. **Deadlocks**: Users selecting multiple seats in a different order (e.g., User A selects `[1, 2]`, User B selects `[2, 1]`) can lock rows in opposite order and deadlock the database.
3. **Cart Abandonment**: If users hold seats but never complete payment, seats stay locked forever unless released by an authoritative background scheduler.
4. **Gate Turnstile Race Conditions**: Fraudsters duplicating QR codes can try to scan through two venue turnstiles at the same instant.
5. **Multi-Showtime Schedule Inconsistencies**: Movie theaters running multiple shows per day require isolated seat inventories per showtime while preserving chronological date and time sorting from morning to night.

This project solves these problems with database-level atomicity, deterministic seat ordering, BullMQ delayed workers, conditional gate check-in, and per-show seat inventories.

---

## Architecture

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
                       |  - Socket.IO Per-Event Rooms          |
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
            |  - Atomic UPDATE ...      |   +-------------------+
            +---------------------------+
```

---

## Technical Deep Dive: The Concurrency Engine

### 1. Deterministic ordering and one statement per hold
When a user holds several seats, the IDs are de-duplicated and sorted before the database is touched:
```ts
const sortedIds = [...new Set(seatIds)].sort();
```
The hold itself is a single conditional `UPDATE` (below), and each user's holds are serialised with a `SELECT ... FOR UPDATE` on their `User` row, so two requests from the same user can never leave them holding seats at two events.

### 2. Atomic conditional seat hold
Instead of reading with `findFirst()` and writing later, the hold runs one atomic conditional `UPDATE` inside a Prisma transaction (`apps/api/src/services/hold.service.ts`):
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
- PostgreSQL takes row-level write locks on the matching rows, so the first concurrent transaction wins and every other one matches 0 rows for those seats.
- A seat is takeable when it is `AVAILABLE`, its hold has expired, or it is already held by the same user (re-selecting or extending a hold).

### 3. All-or-nothing
If a user asks for 3 seats and only 2 were acquired, the transaction throws `409 Conflict` and rolls back, so nobody ends up with a partial cart:
```ts
if (updatedRows.length !== sortedIds.length) {
  throw new AppError(409, 'One or more selected seats are no longer available');
}
```

### 4. Hold expiry: BullMQ + a database sweeper
- After a hold, a delayed BullMQ job (5 minutes) is queued. If the seats are still held and expired when it runs, they go back to `AVAILABLE` and a `seats:released` Socket.IO event updates every open seat map.
- A 60-second periodic job runs the same conditional release for any expired hold the worker missed (for example after a restart).
- The database is the source of truth: every query treats an expired hold as available, even before it is swept.

### 5. Idempotent checkout & atomic promo redemptions
`POST /api/orders/confirm` accepts an `idempotencyKey` and an optional `promoCode`. Replaying the same key returns the original order instead of creating a second one, and promo usage counts (`usedCount < maxUses`) are claimed with an atomic conditional `UPDATE` inside the same transaction as ticket issuance so concurrent checkouts can never exceed a coupon's limit.

### 6. Atomic gate check-in
Two scanners reading the same QR code at once cannot both succeed:
```sql
UPDATE "Ticket"
SET "checkedInAt" = NOW(), "updatedAt" = NOW()
WHERE id = $1 AND "checkedInAt" IS NULL
RETURNING id, "checkedInAt";
```
The loser gets 0 rows and a `409 Ticket already used`.

---

## Cinema Multi-Showtime System

Cinema events (`THEATER_DOLBY` layout) are scheduled by **showtimes**:

- Each show has its **own seat inventory** (`AVAILABLE` / `HELD` / `SOLD`) and its own **tier prices** (VIP, Premium, Standard).
- The seat picker groups shows by date (Today, Tomorrow, then weekday/day/month), sorted earliest first, and defaults to the next upcoming show.
- Each showtime shows a status indicator: Available, Selling fast or Sold out.
- A show with sold tickets cannot be deleted; moving it asks for confirmation and emails the ticket holders.

All other venue types (conference hall, auditorium, concert arena, other) have a single start time.

---

## Tickets and Printing

On **My tickets** (`/my-tickets`) every order has its own **Print tickets** button, which prints only that order's tickets with print-specific styles, one QR code per seat. A ticket code can be copied for manual entry at the gate.

### Ticket transfer

A ticket can be sent to another email with the **Transfer** button on **My tickets**.

- The ticket gets a **new `qrToken` the moment it is transferred**, so the old QR (and any screenshot or copy of it) stops working straight away. The ticket id is no longer accepted at the gate for a transferred ticket either.
- If the email already has an account the ticket moves right away. If not, the transfer is **pending**: the sender sees "Transfer pending" and no QR, and the ticket moves to the new person the first time they sign up or sign in with that email (Google, password or the emailed code). The sender can cancel while it is pending.
- Not allowed once the ticket is checked in, the event started or was cancelled, or after 5 transfers of the same ticket. Every transfer is kept in the `TicketTransfer` table.
- `Ticket.ownerId` is who holds the ticket now. The buyer stays on the `Order`. Event update emails go to the current holders, and the check-in screen shows the holder's email.

### Live QR codes (anti screenshot)

An organizer can switch on **Live QR codes** for an event (when creating it, or later on its edit page). Then:

- The ticket page shows a QR that is replaced every 25 seconds. A code is `v1.<ticketId>.<time>.<signature>`, signed with HMAC-SHA256 (key derived from `JWT_SECRET`) and accepted for about 60 seconds.
- The signature also covers the ticket's current `qrToken`, so a transfer kills all older codes at once. The check-in route refuses the plain token and the ticket id for these events.
- The confirmation email and the checkout response contain no QR and no ticket code for these events, and the print view only says "Open My tickets on your phone".
- The trade-off: holders need internet at the gate and must open the page on their phone. Turning the option on or off after sales emails all ticket holders.

---

## Tech Stack

| Category | Technology |
|---|---|
| **Frontend** | Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS, Framer Motion, Zustand, TanStack Query, Socket.IO Client, html5-qrcode, @react-oauth/google |
| **Backend** | Node.js 20, Express, TypeScript, Zod, JWT (httpOnly cookies), Google sign-in (google-auth-library), Socket.IO, BullMQ, Redis, Pino, Resend, QRCode |
| **Database** | PostgreSQL 16, Prisma ORM with raw atomic `$queryRaw` statements |
| **Tooling** | pnpm workspaces, Docker (multi-stage) + Docker Compose, GitHub Actions |

---

## Repository Structure

```
bookmyseat/
├── apps/
│   ├── api/                      # Express backend
│   │   ├── prisma/               # schema.prisma, migrations/, seed.ts
│   │   ├── scripts/              # check-seat-layout.ts, clean-db.ts, reset-neon-db.ts
│   │   └── src/
│   │       ├── jobs/             # BullMQ expiry queue/worker, periodic cleanup
│   │       ├── middleware/       # auth + roles, rate limit, Zod validation
│   │       ├── routes/           # auth, events, orders, tickets, organizer
│   │       ├── services/         # holds, orders, promo, ticketTransfer, qr, csv, events, seatLayout, email, organizerInit, venueTemplates
│   │       └── app.ts, index.ts, socket.ts, redis.ts, config.ts ...
│   └── web/                      # Next.js frontend
│       └── src/
│           ├── app/              # events/[id], checkout, my-tickets, organizer, organizer/events/[id]/edit, staff/scanner, login
│           ├── components/       # seat-map, poster-upload, promo-manager, modern-select, modern-datetime, google-button, live-qr, transfer-ticket-modal, sales-analytics, duplicate-event-modal, ShowManager ...
│           ├── hooks/            # countdown, live socket updates
│           ├── lib/, store/      # helpers, Zustand cart store
├── packages/shared/              # Zod schemas and types shared by api and web
├── docker-compose.yml
├── render.yaml
├── vercel.json
├── VERCEL_DEPLOYMENT.md
└── .github/workflows/ci.yml
```

---

## Getting Started

**Prerequisites:** Node.js 20+, [pnpm 10](https://pnpm.io/installation) (`corepack enable` picks up the exact version from `package.json`), and either PostgreSQL 14+ **or** Docker.

Pick one of the three setups. All of them end with the app at **http://localhost:3000** (or **:3001** for the full Docker stack).

### Option 1 - Local or Cloud Services

You need a PostgreSQL database and a Redis instance (e.g. running via Docker, or cloud providers such as Neon PostgreSQL and Upstash Redis).

```bash
git clone https://github.com/ram02krishna/bookmyseat.git
cd bookmyseat
pnpm install                 # also generates the Prisma client
cp .env.example .env
```

Edit `.env` and set:
```env
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/seat_lock?schema=public   # use port 5433 for Docker, or your Neon connection string
REDIS_URL=redis://localhost:6379                                                     # or Upstash rediss:// string
```
*(If you customize the API URL or enable Google sign-in, also copy `apps/web/.env.example` to `apps/web/.env`.)*

Create the database, create the tables, load the demo data and start everything:
```bash
createdb seat_lock           # or: psql -U postgres -c 'CREATE DATABASE seat_lock;'
pnpm db:deploy               # apply the migrations
pnpm db:seed                 # demo events and users (erases existing data!)
pnpm dev                     # API on :4000 and web on :3000
```
To run only one side: `pnpm dev:api` or `pnpm dev:web`.

### Option 2 - Docker for PostgreSQL and Redis, apps on your machine

```bash
git clone https://github.com/ram02krishna/bookmyseat.git
cd bookmyseat
pnpm install
cp .env.example .env         # the defaults already match the Docker containers
docker compose up -d         # PostgreSQL on :5433, Redis on :6379   (or: pnpm docker:infra)
pnpm db:deploy
pnpm db:seed
pnpm dev
```

### Option 3 - Everything in Docker

No Node.js or pnpm needed on your machine.

```bash
git clone https://github.com/ram02krishna/bookmyseat.git
cd bookmyseat
docker compose --profile app up -d --build     # or: pnpm docker:full
docker compose --profile seed run --rm seed    # demo data, run once the API is up (or: pnpm docker:seed)
```
- Web: http://localhost:3001
- API: http://localhost:4000 (health check: http://localhost:4000/health)

The API container applies the database migrations every time it starts. Stop everything with `docker compose --profile app down` (add `-v` to also delete the database volume), or `pnpm docker:down`.

Change host ports with `POSTGRES_PORT`, `REDIS_PORT`, `DOCKER_API_PORT` and `DOCKER_WEB_PORT` (in `.env` or the shell). The Docker setup uses development-mode settings over plain `http://localhost`; it is not a production configuration.

### Demo accounts (created by the seed)

| Role | Email | Password |
|---|---|---|
| Organizer | `organizer@eventseat.com` | `password123` |
| Staff | `staff@eventseat.com` | `password123` |
| Customer | `customer@eventseat.com` | `password123` |

The seed creates four events: a cinema (60 seats, three showtimes), a conference hall (150), an auditorium (240) and a concert arena (400). Even without seeding, the API creates the organizer account on start-up if no organizer exists (`ORGANIZER_EMAIL` / `ORGANIZER_PASSWORD`).

New customers register with Google or with an emailed 6-digit code. In development (`NODE_ENV` is not `production`) the API also returns the code in its response and prints it in the API log, so no email provider is needed.

---

## Common Commands

| Command | What it does |
|---|---|
| `pnpm dev` / `dev:api` / `dev:web` | Run API + web, or just one of them, with hot reload |
| `pnpm build` | Build the shared package, API and web app |
| `pnpm start:api` / `pnpm start:web` | Run the production builds (after `pnpm build`) |
| `pnpm typecheck` | Type-check shared, API and web |
| `pnpm check:layout` | Run the seat-layout generator checks (no database needed) |
| `pnpm db:generate` | Regenerate the Prisma client after editing `schema.prisma` |
| `pnpm db:migrate` | Create a new migration while developing (`prisma migrate dev`) |
| `pnpm db:deploy` | Apply existing migrations (use this for fresh and production databases) |
| `pnpm db:push` | Sync the schema without a migration (quick local experiments only) |
| `pnpm db:seed` | Load demo data. **Deletes all existing users, events and orders.** Refuses to run in production |
| `pnpm db:clean` | Delete all users, orders and tickets and release every seat |
| `pnpm db:reset` | Drop and recreate the `public` schema (wipes the database completely; run `pnpm db:deploy` afterwards) |
| `pnpm db:studio` | Open Prisma Studio |
| `pnpm docker:infra` / `docker:full` / `docker:seed` / `docker:down` | The Docker commands from above |

After changing `schema.prisma`, run `pnpm db:migrate` and commit the new migration folder; CI applies the migrations to a clean database.

---

## Environment Variables

The full list with comments is in [`.env.example`](./.env.example). The ones you will touch most:

| Variable | Used by | Purpose |
|---|---|---|
| `DATABASE_URL` | API, Prisma | PostgreSQL connection string (required) |
| `REDIS_URL` | API | Redis URL (`redis://localhost:6379` for local Docker or `rediss://...` for Upstash) |
| `JWT_SECRET` | API | Session signing key; must be unique and 32+ characters in production |
| `CLIENT_URL` | API | Comma-separated exact frontend origins allowed by CORS |
| `ORGANIZER_EMAIL`, `ORGANIZER_PASSWORD` | API | Organizer account created on first start. This account is the **owner**, the only one who can invite organizers |
| `GOOGLE_CLIENT_ID` | API | Google OAuth Client ID. Leave empty to switch Google sign-in off |
| `NEXT_PUBLIC_GOOGLE_CLIENT_ID` | Web | Same Client ID, shows the Google button (set in `apps/web/.env`) |
| `RESEND_API_KEY`, `RESEND_FROM_EMAIL` | API | Email delivery (required in production) |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | API | Direct signed poster uploads from the organizer dashboard (optional) |
| `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_SOCKET_URL` | Web | Where the browser finds the API (default `http://localhost:4000`; set in `apps/web/.env`) |

---

## Role Hierarchy & Access Control

| Role | How it is created | Can do |
|---|---|---|
| **ORGANIZER (owner)** | The account created at API start-up from `ORGANIZER_EMAIL` (or by the seed) | Everything an organizer can do, and also invite new organizers from the dashboard |
| **ORGANIZER** | Invited by the owner | Use the `/organizer` dashboard: create, edit, duplicate and delete their own events, upload posters via Cloudinary, manage cinema showtimes, tier prices and promo codes, see revenue, occupancy and sales analytics, download attendee lists as CSV, invite and remove their own gate staff |
| **STAFF** | Invited by an organizer | Use `/staff/scanner` (camera QR scanner or manual code entry) to check in tickets for **that organizer's events only** |
| **CUSTOMER** | Anyone who signs up with Google or with email | Browse events, pick showtimes and seats, hold seats for 5 minutes, check out, view, print and transfer tickets |

### How a new person gets their role

Google (or the emailed code) only proves **who** someone is. The role always comes from the database, never from the browser.

1. Everyone who signs up is a `CUSTOMER`.
2. An organizer invites a staff member by email (or the owner invites an organizer). This saves an `Invite` row for that email that is valid for 7 days, and sends them an email.
3. The next time that email signs in (with Google, a password, or the signup code), the invite is applied: their role changes and, for staff, they are linked to the organizer who invited them. The sign-in must use that exact email.
4. Removing a staff member turns them back into a normal `CUSTOMER`, so their own tickets are kept. The role is re-read from the database on every request, so access changes take effect straight away.

If one email has both an organizer invite and a staff invite, the organizer invite wins. An organizer is never downgraded by a staff invite.

---

## Google sign-in

The login page shows a "Continue with Google" button when `NEXT_PUBLIC_GOOGLE_CLIENT_ID` is set. The browser gets an ID token from Google and sends it to `POST /api/auth/google`. The API checks the token with `google-auth-library` (right audience, verified email) and then sets the same httpOnly cookie as a password login. If the email already has a password account, Google is linked to it.

**Setup**

1. In [Google Cloud Console](https://console.cloud.google.com/) create a project and open *APIs & Services > OAuth consent screen*. Choose *External* and add your own email as a test user (while the app is in Testing mode only test users can sign in).
2. Open *Credentials > Create credentials > OAuth client ID > Web application*.
3. Under *Authorized JavaScript origins* add `http://localhost:3000` (and `http://localhost:3001` for the full Docker stack, and your Vercel URL in production). No redirect URI is needed.
4. Copy the Client ID into `GOOGLE_CLIENT_ID` in the root `.env` and into `NEXT_PUBLIC_GOOGLE_CLIENT_ID` in `apps/web/.env`, then restart both apps.

---

## Key API Endpoints

| Method | Endpoint | Description | Auth |
|---|---|---|---|
| `GET` | `/health` | Liveness (`?deep=true` also checks PostgreSQL and Redis) | Public |
| `POST` | `/api/auth/register/send-otp` | Send a 6-digit signup code | Public |
| `POST` | `/api/auth/register/verify-otp` | Verify the code and create the customer account | Public |
| `POST` | `/api/auth/login` | Sign in (sets an httpOnly cookie) | Public |
| `POST` | `/api/auth/google` | Sign in or sign up with a Google ID token | Public |
| `POST` | `/api/auth/forgot-password` | Send a password-reset code | Public |
| `POST` | `/api/auth/reset-password` | Verify the code and set a new password | Public |
| `POST` | `/api/auth/logout` | Clear the session cookie | Public |
| `GET` | `/api/auth/me` | Current user | Signed in |
| `GET` | `/api/events` | Upcoming published events (cached for 5 s) | Public |
| `GET` | `/api/events/:id` | One event with its showtimes | Public |
| `GET` | `/api/events/:id/seats?showId=` | Seat map with live availability | Public |
| `GET` | `/api/events/active-hold` | The signed-in user's current hold, if any | Public (empty when signed out) |
| `POST` | `/api/events/:id/hold` | Atomically hold seats for 5 minutes | Signed in |
| `POST` | `/api/events/:id/release` | Release held seats | Signed in |
| `POST` | `/api/orders/validate-promo` | Validate a promo code and preview discount | Public |
| `POST` | `/api/orders/confirm` | Confirm held seats, apply optional promo code, issue tickets | Signed in |
| `GET` | `/api/orders/my-tickets` | The tickets the user holds now (grouped by order), with QR codes, pending transfers and whether they can be transferred | Signed in |
| `POST` | `/api/tickets/:id/transfer` | Send a ticket to another email (the old QR stops working) | Ticket holder |
| `DELETE` | `/api/tickets/:id/transfer` | Cancel a transfer that nobody has accepted yet | Ticket holder |
| `GET` | `/api/tickets/:id/qr` | A fresh live QR for a ticket at a live QR event | Ticket holder |
| `POST` | `/api/tickets/check-in` | Check a ticket in by QR token or ticket ID (only for events of the staff member's organizer, or the organizer's own events) | Staff / Organizer |
| `GET` | `/api/organizer/stats` | Dashboard totals and per-event stats | Organizer |
| `GET` | `/api/organizer/analytics` | Sales per day and revenue by tier. Query: `days` (7, 30, 90, 365) and optional `eventId` | Organizer |
| `GET` | `/api/organizer/events/:id/attendees.csv` | Attendee list of an event as a CSV file | Organizer (own event) |
| `POST` | `/api/organizer/events/:id/duplicate` | Copy an event (seat map, prices, showtimes) to a new date | Organizer (own event) |
| `POST` | `/api/organizer/events` | Create an event (capacity-driven seat map, cinema showtimes) | Organizer |
| `GET` / `PUT` / `DELETE` | `/api/organizer/events/:id` | Read for editing / update / delete one of your events | Organizer |
| `GET` | `/api/organizer/events/:id/stats` | Tier, show and check-in breakdown | Organizer |
| `POST` | `/api/organizer/events/:id/shows` | Add a showtime (cinema) | Organizer |
| `PUT` / `DELETE` | `/api/organizer/events/:id/shows/:showId` | Change or remove a showtime (blocked when tickets are sold) | Organizer |
| `GET` / `POST` | `/api/organizer/staff` | List my staff and pending invites / invite a staff member by email | Organizer |
| `DELETE` | `/api/organizer/staff/:id` | Remove a staff member's scanner access (they stay a customer) | Organizer |
| `DELETE` | `/api/organizer/staff/invites/:id` | Cancel a staff invite that has not been used | Organizer |
| `GET` / `POST` | `/api/organizer/promos` | List or create promo / discount codes | Organizer |
| `PATCH` / `DELETE` | `/api/organizer/promos/:id` | Pause, activate, or delete a promo code | Organizer |
| `GET` | `/api/organizer/uploads/cloudinary-status` | Check whether Cloudinary uploads are configured | Organizer |
| `POST` | `/api/organizer/uploads/poster-signature` | Get signed Cloudinary parameters for direct poster upload | Organizer |
| `GET` | `/api/organizer/organizers` | List organizers and pending organizer invites | Owner |
| `POST` | `/api/organizer/organizers/invite` | Invite a new organizer by email | Owner |
| `DELETE` | `/api/organizer/organizers/invites/:id` | Cancel an organizer invite that has not been used | Owner |

---

## Event Editing, Analytics & Organizer Tools

- **Ownership:** every event belongs to the organizer who created it; edits, deletes, duplication, promo codes, CSV exports and stats check this.
- **Capacity-driven seats:** the organizer picks total seats (1–2000), optional seats per row and the VIP / Premium split. Automatic row widths scale cleanly in even symmetrical blocks (`12` per row up to 80 seats, `18` / `9+9` for 81–300, `24` for 301–700, `28` for 701+) with partial rows centered across the aisle and aligned outer row labels.
- **Safe changes:** growing capacity appends seats at the back; shrinking only removes seats that are not sold or currently held. Changing the date, venue or location of an event with sold tickets requires confirmation and emails the ticket holders (times in IST).
- **Posters & trailers:** upload poster images directly to **Cloudinary** (up to 5 MB via signed server upload parameters, with an optional URL input fallback) and attach cinema trailer links (`trailerUrl`).
- **Promo & discount codes:** create percentage (`FIRST10` with optional max discount cap) or flat `₹` coupons scoped globally or to one event, with optional minimum order, usage limits (`maxUses`), expiry, pause/activate controls, and live validation at `/checkout`.
- **Event duplication:** duplicate any owned event (seat map, pricing and showtimes) to a new date from the organizer dashboard.
- **Sales analytics & CSV export:** view daily sales and revenue by tier (`7`, `30`, `90`, `365` days, optionally filtered by event), and export per-event attendee lists as CSV.

---

## Load Testing

The hold endpoint was load-tested with 1,000 concurrent hold requests from 200 virtual users competing for 50 seats, with no duplicate holds, no duplicate tickets and no 5xx responses (about 900 requests/second, p95 66 ms). That load-test script is **not part of this repository**, so the numbers cannot be reproduced from here.

---

## Deployment

Deploying the web app to Vercel and the API to a long-running host is covered in [VERCEL_DEPLOYMENT.md](./VERCEL_DEPLOYMENT.md).
