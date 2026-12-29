# Setup & Environment Guide

**Prerequisites:** Node.js 20+, [pnpm 10](https://pnpm.io/installation) (`corepack enable`), and either PostgreSQL 14+ / Redis **or** Docker.

---

## Option 1 — Local or Cloud Services

Use local PostgreSQL + Redis or cloud providers such as Neon PostgreSQL and Upstash Redis:

```bash
git clone https://github.com/ram02krishna/bookmyseat.git
cd bookmyseat
pnpm install                 # also generates the Prisma client
cp .env.example .env
```

Edit `.env`:
```env
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/seat_lock?schema=public   # port 5433 for Docker, or Neon URL
REDIS_URL=redis://localhost:6379                                                     # or Upstash rediss:// URL
```
*(To customize the API URL or enable Google sign-in, also copy `apps/web/.env.example` to `apps/web/.env`.)*

```bash
createdb seat_lock           # or: psql -U postgres -c 'CREATE DATABASE seat_lock;'
pnpm db:deploy               # apply migrations
pnpm db:seed                 # load demo data (erases existing data!)
pnpm dev                     # API on :4000, web on :3000
```

## Option 2 — Docker for DB & Redis, Apps Locally

```bash
git clone https://github.com/ram02krishna/bookmyseat.git
cd bookmyseat
pnpm install
cp .env.example .env         # defaults match Docker Compose ports
docker compose up -d         # PostgreSQL on :5433, Redis on :6379   (or: pnpm docker:infra)
pnpm db:deploy
pnpm db:seed
pnpm dev
```

## Option 3 — Everything in Docker

```bash
git clone https://github.com/ram02krishna/bookmyseat.git
cd bookmyseat
docker compose --profile app up -d --build     # or: pnpm docker:full
docker compose --profile seed run --rm seed    # run once API is up (or: pnpm docker:seed)
```
- Web: http://localhost:3001
- API: http://localhost:4000 (health check: http://localhost:4000/health)

Stop with `docker compose --profile app down` (add `-v` to wipe the DB volume), or `pnpm docker:down`. Host ports can be customized via `POSTGRES_PORT`, `REDIS_PORT`, `DOCKER_API_PORT`, and `DOCKER_WEB_PORT`.

---

## Demo Accounts (Seeded)

| Role | Email | Password |
|---|---|---|
| Organizer | `organizer@eventseat.com` | `password123` |
| Staff | `staff@eventseat.com` | `password123` |
| Customer | `customer@eventseat.com` | `password123` |

In development (`NODE_ENV` ≠ `production`), registration and reset OTP codes are returned in the API response and logged in the console, so no email provider is required.

---

## Common Commands

| Command | What it does |
|---|---|
| `pnpm dev` / `dev:api` / `dev:web` | Run API + web (or one) with hot reload |
| `pnpm build` | Build `@repo/shared`, API, and web |
| `pnpm start:api` / `start:web` | Start production builds |
| `pnpm typecheck` | Type-check all workspaces |
| `pnpm check:layout` | Run seat-layout generator checks (no DB required) |
| `pnpm db:generate` | Regenerate Prisma client after editing `schema.prisma` |
| `pnpm db:migrate` | Create a new migration (`prisma migrate dev`) |
| `pnpm db:deploy` | Apply existing migrations |
| `pnpm db:push` | Sync schema without a migration (local experiments only) |
| `pnpm db:seed` | Load demo data (**erases existing data**; blocked in production) |
| `pnpm db:clean` | Delete users, orders, and tickets and release seats |
| `pnpm db:reset` | Drop and recreate `public` schema |
| `pnpm db:studio` | Open Prisma Studio |
| `pnpm docker:infra` / `docker:full` / `docker:seed` / `docker:down` | Docker helpers |

---

## Environment Variables

See [`.env.example`](../.env.example) for the complete annotated list. Key variables:

| Variable | Used by | Purpose |
|---|---|---|
| `DATABASE_URL` | API, Prisma | PostgreSQL connection string |
| `REDIS_URL` | API | Redis URL (`redis://...` or `rediss://...`) |
| `JWT_SECRET` | API | Session signing key (unique, 32+ chars in production) |
| `CLIENT_URL` | API | Comma-separated exact frontend origins allowed by CORS |
| `ORGANIZER_EMAIL`, `ORGANIZER_PASSWORD` | API | Owner organizer account created on startup |
| `GOOGLE_CLIENT_ID` | API | Google OAuth Client ID (optional) |
| `NEXT_PUBLIC_GOOGLE_CLIENT_ID` | Web | Same Client ID for the Google button (`apps/web/.env`) |
| `RESEND_API_KEY`, `RESEND_FROM_EMAIL` | API | Email delivery (required in production) |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | API | Signed poster uploads (optional) |
| `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_SOCKET_URL` | Web | API & Socket.IO base URL (`apps/web/.env`) |
