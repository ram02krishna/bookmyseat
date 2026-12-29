# Features, Roles & Auth

## Tickets & Printing

On **My tickets** (`/my-tickets`), each order has its own **Print tickets** button that prints only that order's passes with print-specific styles (one QR per seat) and a copyable ticket code for manual gate entry.

### Ticket transfer
- Sending a ticket via **Transfer** immediately rotates `qrToken`, invalidating the old QR (and any screenshot/copy).
- If the recipient already has an account, ownership moves immediately (`Ticket.ownerId`). Otherwise, the transfer stays `PENDING` until they sign up or sign in with that exact email (and the sender can cancel while pending).
- Not allowed once checked in, after the event starts or is cancelled, or after 5 transfers of the same ticket. Full history is stored in `TicketTransfer`.

### Live QR codes (anti-screenshot)
When **Live QR codes** is enabled on an event:
- `/my-tickets` refreshes the QR every 25 seconds with a signed token: `v1.<ticketId>.<time>.<hmac>` (valid ~60 seconds, key derived from `JWT_SECRET`).
- The signature binds to the ticket's current `qrToken`, so transfers invalidate all prior live codes immediately.
- Static QR tokens and ticket IDs are rejected at check-in, and confirmation emails omit QR images and codes.
- Trade-off: holders need internet at the gate and must show their phone (no printouts).

---

## Organizer Tools

- **Ownership:** every event belongs to the organizer who created it; edits, deletes, duplication, promos, CSV exports, and stats enforce ownership.
- **Capacity-driven seating:** pick total seats (1–2000), optional seats per row, and VIP/Premium split. Row widths scale symmetrically (`12` up to 80 seats, `18` for 81–300, `24` for 301–700, `28` for 701+).
- **Safe edits:** expanding adds seats at the back; shrinking only removes unsold/unheld seats. Date, venue, or location changes on events with sold tickets require confirmation and email holders (IST).
- **Posters & trailers:** direct signed **Cloudinary** poster uploads (up to 5 MB, URL fallback) and cinema trailer links (`trailerUrl`).
- **Promo codes:** percentage (with optional max discount cap) or flat `₹` coupons, scoped globally or per event, with optional min order, usage limits (`maxUses`), expiry, and pause/activate toggles.
- **Duplication, analytics & CSV export:** copy an event to a new date, inspect daily/tier revenue (`7`, `30`, `90`, `365` days), and export attendee lists as CSV.

---

## Role Hierarchy & Invites

| Role | How it is created | Permissions |
|---|---|---|
| **ORGANIZER (owner)** | Account created from `ORGANIZER_EMAIL` at API startup | All organizer permissions + invite new organizers |
| **ORGANIZER** | Invited by the owner | Create/edit/duplicate/delete own events, manage showtimes/promos, view analytics, export CSV, manage own staff |
| **STAFF** | Invited by an organizer | Use `/staff/scanner` to check in tickets for **that organizer's events only** |
| **CUSTOMER** | Sign up with Google or email OTP | Browse events, hold seats, checkout, view/print/transfer tickets |

Roles always come from the database (re-read on every request) and never from the browser. Invites expire after 7 days and apply on the next sign-in matching the invited email. Removing a staff member reverts them to `CUSTOMER` so their own tickets are preserved. If an email has both an organizer and staff invite, the organizer invite wins.

---

## Google Sign-In Setup

When `NEXT_PUBLIC_GOOGLE_CLIENT_ID` is set, the login page renders a "Continue with Google" button. The API verifies the Google ID token via `google-auth-library` and issues the same httpOnly session cookie used by password login (linking to existing password accounts with the same verified email).

1. In [Google Cloud Console](https://console.cloud.google.com/), create a project and configure *APIs & Services > OAuth consent screen* (*External*, add test users while in Testing mode).
2. Create *Credentials > OAuth client ID > Web application*.
3. Add authorized JavaScript origins: `http://localhost:3000` (plus `http://localhost:3001` for full Docker, and your production Vercel URL).
4. Set the Client ID as `GOOGLE_CLIENT_ID` in root `.env` and `NEXT_PUBLIC_GOOGLE_CLIENT_ID` in `apps/web/.env`, then restart both apps.
