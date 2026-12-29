# API Reference

Base URL (local): `http://localhost:4000`

List endpoints supporting optional pagination accept `?limit=<1..100>&offset=<0+>`. When `limit` is omitted, the full list is returned unchanged; when provided, the response includes:
```json
{ "pagination": { "total": 42, "limit": 20, "offset": 0, "hasMore": true } }
```

## Health

| Method | Endpoint | Description | Auth |
|---|---|---|---|
| `GET` | `/` | Minimal liveness probe (`{"status":"ok"}`) | Public |
| `GET` | `/health` | Health status (`?deep=true` also checks PostgreSQL and Redis) | Public |

## Authentication

| Method | Endpoint | Description | Auth |
|---|---|---|---|
| `POST` | `/api/auth/register/send-otp` | Send a 6-digit signup code | Public |
| `POST` | `/api/auth/register/verify-otp` | Verify the code and create the customer account | Public |
| `POST` | `/api/auth/login` | Sign in (sets httpOnly cookie) | Public |
| `POST` | `/api/auth/google` | Sign in or sign up with a Google ID token | Public |
| `POST` | `/api/auth/forgot-password` | Send a password-reset code | Public |
| `POST` | `/api/auth/reset-password` | Verify the code and set a new password | Public |
| `POST` | `/api/auth/logout` | Clear the session cookie | Public |
| `GET` | `/api/auth/me` | Current user | Signed in |

## Events & Holds

| Method | Endpoint | Description | Auth |
|---|---|---|---|
| `GET` | `/api/events` | Upcoming published events (cached 5 s, supports `?limit=&offset=`) | Public |
| `GET` | `/api/events/:id` | Single event with showtimes | Public |
| `GET` | `/api/events/:id/seats?showId=` | Seat map with live availability | Public |
| `GET` | `/api/events/active-hold` | Current user's active hold, if any | Public (empty if signed out) |
| `POST` | `/api/events/:id/hold` | Atomically hold seats for 5 minutes | Signed in |
| `POST` | `/api/events/:id/release` | Release held seats | Signed in |

## Orders & Tickets

| Method | Endpoint | Description | Auth |
|---|---|---|---|
| `POST` | `/api/orders/validate-promo` | Validate a promo code and preview discount | Public |
| `POST` | `/api/orders/confirm` | Confirm held seats, apply optional promo code, issue tickets | Signed in |
| `GET` | `/api/orders/my-tickets` | Tickets currently held by the user, grouped by order (supports `?limit=&offset=`) | Signed in |
| `POST` | `/api/tickets/:id/transfer` | Transfer a ticket to another email (invalidates old QR) | Ticket holder |
| `DELETE` | `/api/tickets/:id/transfer` | Cancel a pending transfer | Ticket holder |
| `GET` | `/api/tickets/:id/qr` | Fetch a fresh live rotating QR code | Ticket holder |
| `POST` | `/api/tickets/check-in` | Check in a ticket by QR token or ticket ID | Staff / Organizer |

## Organizer & Owner

All `/api/organizer/*` routes are split into modular routers under `apps/api/src/routes/organizer/`.

| Method | Endpoint | Description | Auth |
|---|---|---|---|
| `GET` | `/api/organizer/stats` | Dashboard totals and per-event stats | Organizer |
| `GET` | `/api/organizer/analytics` | Daily sales and revenue by tier (`days`: 7, 30, 90, 365; optional `eventId`) | Organizer |
| `POST` | `/api/organizer/events` | Create an event (capacity-driven seat map, cinema showtimes) | Organizer |
| `GET` / `PUT` / `DELETE` | `/api/organizer/events/:id` | Read / update / delete an owned event | Organizer |
| `GET` | `/api/organizer/events/:id/stats` | Tier, show, and check-in breakdown | Organizer |
| `POST` | `/api/organizer/events/:id/duplicate` | Duplicate an event to a new date | Organizer |
| `GET` | `/api/organizer/events/:id/attendees.csv` | Export attendee list as CSV | Organizer |
| `POST` | `/api/organizer/events/:id/shows` | Add a showtime (cinema) | Organizer |
| `PUT` / `DELETE` | `/api/organizer/events/:id/shows/:showId` | Update or delete a showtime | Organizer |
| `GET` / `POST` | `/api/organizer/staff` | List staff and pending invites / invite staff by email | Organizer |
| `DELETE` | `/api/organizer/staff/:id` | Remove scanner access (account stays a customer) | Organizer |
| `DELETE` | `/api/organizer/staff/invites/:id` | Cancel a pending staff invite | Organizer |
| `GET` / `POST` | `/api/organizer/promos` | List (supports `?limit=&offset=`) or create promo codes | Organizer |
| `PATCH` / `DELETE` | `/api/organizer/promos/:id` | Pause, activate, or delete a promo code | Organizer |
| `GET` | `/api/organizer/uploads/cloudinary-status` | Check whether Cloudinary uploads are configured | Organizer |
| `POST` | `/api/organizer/uploads/poster-signature` | Get signed Cloudinary upload parameters | Organizer |
| `GET` | `/api/organizer/organizers` | List organizers and pending organizer invites | Owner |
| `POST` | `/api/organizer/organizers/invite` | Invite a new organizer by email | Owner |
| `DELETE` | `/api/organizer/organizers/invites/:id` | Cancel a pending organizer invite | Owner |
