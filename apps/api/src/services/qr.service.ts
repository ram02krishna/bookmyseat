import crypto from 'crypto';
import qrcode from 'qrcode';
import { config } from '../config';

// A "live" QR holds a signed code that is only good for about a minute.
// The ticket page asks for a new one every few seconds, so a screenshot is useless soon after.
//
// code = v1.<ticketId>.<seconds when it was made>.<signature>
// The signature also covers the ticket's current qrToken, so a transfer (which makes a new qrToken)
// makes every older code stop working straight away.

export const QR_REFRESH_SECONDS = 25;
const QR_VALID_SECONDS = 60;

const signingKey = crypto.createHmac('sha256', config.JWT_SECRET).update('seat-lock-live-qr-v1').digest();

function sign(ticketId: string, issuedAt: number, qrToken: string): string {
  return crypto
    .createHmac('sha256', signingKey)
    .update(`${ticketId}.${issuedAt}.${qrToken}`)
    .digest('base64url')
    .slice(0, 22);
}

export function isLiveCode(text: string): boolean {
  return text.startsWith('v1.');
}

export function makeLiveCode(ticket: { id: string; qrToken: string }, now = Date.now()): string {
  const issuedAt = Math.floor(now / 1000);
  return `v1.${ticket.id}.${issuedAt}.${sign(ticket.id, issuedAt, ticket.qrToken)}`;
}

export function parseLiveCode(code: string): { ticketId: string; issuedAt: number; sig: string } | null {
  const parts = code.trim().split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') return null;
  const [, ticketId, issuedAtText, sig] = parts as [string, string, string, string];
  if (!/^[0-9a-f-]{36}$/i.test(ticketId) || !/^\d{9,12}$/.test(issuedAtText) || !/^[A-Za-z0-9_-]{22}$/.test(sig)) {
    return null;
  }
  return { ticketId, issuedAt: Number(issuedAtText), sig };
}

// 'bad' = the signature does not match, 'expired' = real code but too old
export function checkLiveCode(
  parsed: { ticketId: string; issuedAt: number; sig: string },
  ticket: { qrToken: string },
  now = Date.now()
): 'ok' | 'bad' | 'expired' {
  const expected = Buffer.from(sign(parsed.ticketId, parsed.issuedAt, ticket.qrToken));
  const given = Buffer.from(parsed.sig);
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return 'bad';

  const ageSeconds = now / 1000 - parsed.issuedAt;
  if (ageSeconds > QR_VALID_SECONDS || ageSeconds < -5) return 'expired';
  return 'ok';
}

export async function liveQrDataUrl(ticket: { id: string; qrToken: string }): Promise<string> {
  return qrcode.toDataURL(makeLiveCode(ticket), { width: 260, margin: 1, errorCorrectionLevel: 'M' });
}
