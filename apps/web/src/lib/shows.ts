// shared showtime validation/conversion used by both New Event and Edit Event forms

export type TierKey = 'VIP' | 'PREMIUM' | 'STANDARD';
export type TierPricing = Partial<Record<TierKey, number>>;

// UI show item (pricing in paise, matching the API)
export interface ShowTimingItem {
  id: string;
  startsAt: string;
  pricing?: TierPricing | null;
  totalSeats?: number;
  soldSeats?: number;
  heldSeats?: number;
  availableSeats?: number;
  soldOut?: boolean;
  occupancyRate?: number;
  revenueCents?: number;
}

// form input state (rupees, local datetime)
export interface ShowFormValues {
  startsAt: string;
  vip: string;
  premium: string;
  standard: string;
}

// fallback prices matching the cinema template when none are set yet
export const CINEMA_DEFAULT_RUPEES = { vip: '1200', premium: '700', standard: '400' };

// datetime-local expects local time, not UTC
export function toLocalInput(iso: string | Date): string {
  const d = new Date(iso);
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
}

export function localNowForInput(): string {
  return toLocalInput(new Date());
}

export function paiseToRupeeString(paise: number | null | undefined, fallback: string): string {
  return paise == null || !Number.isFinite(paise) || paise <= 0 ? fallback : String(paise / 100);
}

export function rupeesToPaise(value: string, label: string): number {
  const n = Number(value);
  if (!value.trim() || !Number.isFinite(n) || n <= 0) throw new Error(`Enter a price above zero for ${label}.`);
  return Math.round(n * 100);
}

export function showFormFromPricing(startsAt: string, pricing?: TierPricing | null, fallback?: TierPricing | null): ShowFormValues {
  const p = pricing ?? fallback ?? undefined;
  return {
    startsAt,
    vip: paiseToRupeeString(p?.VIP ?? fallback?.VIP, CINEMA_DEFAULT_RUPEES.vip),
    premium: paiseToRupeeString(p?.PREMIUM ?? fallback?.PREMIUM, CINEMA_DEFAULT_RUPEES.premium),
    standard: paiseToRupeeString(p?.STANDARD ?? fallback?.STANDARD, CINEMA_DEFAULT_RUPEES.standard),
  };
}

export interface ValidatedShow {
  startsAt: string; // ISO
  pricing: Required<TierPricing>; // paise
}

// validates a show form; otherShows excludes the show being edited for duplicate-time checks
export function validateShowForm(values: ShowFormValues, otherShows: Array<{ startsAt: string }>, now = Date.now()): ValidatedShow {
  if (!values.startsAt) throw new Error('Pick a date and time for the show.');
  const when = new Date(values.startsAt);
  if (Number.isNaN(when.getTime())) throw new Error('That show date and time is not valid.');
  if (when.getTime() <= now) throw new Error('The show needs to be in the future.');
  if (otherShows.some((s) => new Date(s.startsAt).getTime() === when.getTime())) {
    throw new Error('Another show is already scheduled at that date and time.');
  }
  return {
    startsAt: when.toISOString(),
    pricing: {
      VIP: rupeesToPaise(values.vip, 'VIP'),
      PREMIUM: rupeesToPaise(values.premium, 'Premium'),
      STANDARD: rupeesToPaise(values.standard, 'Standard'),
    },
  };
}

export function sortShows<T extends { startsAt: string }>(shows: T[]): T[] {
  return [...shows].sort((a, b) => new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime());
}

// default prices for a new show: most recently added show, or cinema defaults
export function latestShowPricing(shows: ShowTimingItem[]): TierPricing | undefined {
  for (let i = shows.length - 1; i >= 0; i--) {
    if (shows[i]?.pricing) return shows[i]!.pricing!;
  }
  return undefined;
}
