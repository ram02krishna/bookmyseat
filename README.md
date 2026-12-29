# BookMySeat

A full-stack, concurrency-safe event ticketing platform with interactive SVG seat maps, real-time hold synchronization, multi-showtime cinema scheduling, ticket transfers, live rotating QR codes, and gate turnstile check-in.

## Highlights

- **Zero double bookings:** atomic conditional PostgreSQL updates, deterministic seat ordering, and all-or-nothing holds
- **Real-time seat maps:** live Socket.IO updates (with Redis adapter support) and 5-minute BullMQ hold expiry + periodic DB cleanup
- **Multi-showtime cinemas:** isolated per-show inventories, tier pricing, and chronological show selectors
- **Secure ticketing:** ticket transfers with instant QR rotation, anti-screenshot live rotating QR codes, and atomic gate check-in
- **Organizer tools:** analytics, promo codes, CSV attendee export, event duplication, Cloudinary poster uploads, and role-based invites

## Tech Stack

| Layer | Technologies |
|---|---|
| **Frontend** | Next.js 15, React 19, TypeScript, Tailwind CSS, Zustand, TanStack Query, Socket.IO Client |
| **Backend** | Node.js 20, Express, TypeScript, Zod, JWT Cookies, Google OAuth, Socket.IO, BullMQ, Redis, Resend |
| **Database** | PostgreSQL 16, Prisma ORM |
| **Tooling** | pnpm workspaces, Docker Compose, GitHub Actions |

## Quick Start

```bash
git clone https://github.com/ram02krishna/bookmyseat.git
cd bookmyseat
pnpm install
cp .env.example .env
pnpm docker:infra      # PostgreSQL on :5433, Redis on :6379
pnpm db:deploy
pnpm db:seed           # demo users and events (erases existing data)
pnpm dev               # web on :3000, API on :4000
```

**Demo accounts:** `organizer@eventseat.com`, `staff@eventseat.com`, `customer@eventseat.com` (password: `password123`).

See [docs/setup.md](./docs/setup.md) for local/cloud, full-Docker, and environment variable setup.

## Structure

```
bookmyseat/
├── apps/
│   ├── api/            # Express API, Prisma schema & migrations, BullMQ jobs
│   └── web/            # Next.js 15 App Router frontend
├── packages/shared/    # Shared Zod schemas, types & seat-layout helpers
└── docs/               # Architecture, API, features & setup guides
```

## Scripts

| Command | Description |
|---|---|
| `pnpm dev` | Run API and web with hot reload |
| `pnpm build` | Build shared package, API, and web |
| `pnpm typecheck` | Type-check all workspaces |
| `pnpm check:layout` | Verify seat-layout generator (no DB needed) |
| `pnpm db:deploy` | Apply database migrations |
| `pnpm db:seed` | Load demo data (blocked in production) |

## Documentation

- [Architecture & Concurrency Engine](./docs/architecture.md)
- [Setup & Environment Variables](./docs/setup.md)
- [API Reference](./docs/api.md)
- [Features, Roles & Google Auth](./docs/features.md)
- [Vercel Deployment Guide](./VERCEL_DEPLOYMENT.md)
