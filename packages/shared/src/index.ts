import { z } from 'zod';

export interface HealthResponse {
  status: 'ok' | 'error' | 'degraded';
  uptime: number;
  timestamp: string;
  db?: string;
  redis?: string;
}

// used to invite a staff member (by an organizer) or a new organizer (by the owner)
export const InviteSchema = z.object({
  email: z.string().email('Invalid email address'),
});
export type InviteInput = z.infer<typeof InviteSchema>;

export const GoogleLoginSchema = z.object({
  credential: z.string().min(1, 'Google credential is required'),
});
export type GoogleLoginInput = z.infer<typeof GoogleLoginSchema>;

export const LoginSchema = z.object({
  email: z.string().email('Invalid email address'),
  password: z.string().min(1, 'Password is required'),
});
export type LoginInput = z.infer<typeof LoginSchema>;

export const SendOtpRegisterSchema = z.object({
  email: z.string().email('Invalid email address'),
  password: z.string().min(6, 'Password must be at least 6 characters'),
});
export type SendOtpRegisterInput = z.infer<typeof SendOtpRegisterSchema>;

export const VerifyOtpRegisterSchema = z.object({
  email: z.string().email('Invalid email address'),
  otp: z.string().length(6, 'Verification code must be 6 digits'),
});
export type VerifyOtpRegisterInput = z.infer<typeof VerifyOtpRegisterSchema>;

export const ForgotPasswordSchema = z.object({
  email: z.string().email('Invalid email address'),
});
export type ForgotPasswordInput = z.infer<typeof ForgotPasswordSchema>;

export const ResetPasswordSchema = z.object({
  email: z.string().email('Invalid email address'),
  otp: z.string().length(6, 'Verification code must be 6 digits'),
  newPassword: z.string().min(6, 'Password must be at least 6 characters'),
});
export type ResetPasswordInput = z.infer<typeof ResetPasswordSchema>;

export const VenueTypeEnum = z.enum([
  'THEATER_DOLBY',
  'CONFERENCE_HALL',
  'AUDITORIUM',
  'ARENA',
  'OTHERS',
]);
export type VenueType = z.infer<typeof VenueTypeEnum>;

export const MAX_SEATS_PER_EVENT = 2000;
export const MAX_SEATS_PER_ROW = 50;
export const PRICING_TIERS = ['VIP', 'PREMIUM', 'STANDARD'] as const;
export type PricingTier = (typeof PRICING_TIERS)[number];

export function autoSeatsPerRow(total: number): number {
  if (total <= 12) return Math.max(1, total);
  if (total <= 80) return 12;
  if (total <= 300) return 18;
  if (total <= 700) return 24;
  return 28;
}

const seatCountSchema = z
  .number({ invalid_type_error: 'Total seats must be a number' })
  .int('Total seats must be a whole number')
  .min(1, 'An event needs at least 1 seat')
  .max(MAX_SEATS_PER_EVENT, `An event can have at most ${MAX_SEATS_PER_EVENT} seats`);

const priceCentsSchema = z
  .number({ invalid_type_error: 'Price must be a number' })
  .int('Price must be a whole number of paise')
  .positive('Price must be above zero');

export const PricingSchema = z
  .object({
    VIP: priceCentsSchema.optional(),
    PREMIUM: priceCentsSchema.optional(),
    STANDARD: priceCentsSchema.optional(),
  })
  .strict();
export type PricingInput = z.infer<typeof PricingSchema>;

// accepts an HTTP(S) URL, or '' / null to clear it
const nullableHttpUrlSchema = (label: string) =>
  z.union([
    z.literal('').transform(() => null),
    z.null(),
    z
      .string()
      .trim()
      .max(2000, `${label} URL is too long`)
      .url(`${label} must be a valid URL`)
      .refine((u) => /^https?:\/\//i.test(u), `${label} URL must start with http:// or https://`),
  ]);

const nullableTextSchema = (max: number, label: string) =>
  z.union([
    z
      .string()
      .trim()
      .max(max, `${label} must be at most ${max} characters`)
      .transform((v) => (v === '' ? null : v)),
    z.null(),
  ]);

// only cinema events support multiple independently-priced showtimes
export const CINEMA_VENUE_TYPE = 'THEATER_DOLBY' as const;
export const isCinemaVenueType = (type: string | null | undefined): boolean => type === CINEMA_VENUE_TYPE;

export const CreateShowSchema = z.object({
  startsAt: z.string().datetime('Must be a valid ISO datetime string'),
  pricing: PricingSchema.optional(),
});
export type CreateShowInput = z.infer<typeof CreateShowSchema>;

export const UpdateShowSchema = z
  .object({
    startsAt: z.string().datetime('Must be a valid ISO datetime string').optional(),
    pricing: PricingSchema.optional(),
    // must be true to move a show that already has sold tickets (emails holders)
    confirm: z.boolean().optional(),
  })
  .refine((v) => v.startsAt !== undefined || v.pricing !== undefined, {
    message: 'Change the show time or its prices',
  });
export type UpdateShowInput = z.infer<typeof UpdateShowSchema>;

export const CreateEventSchema = z
  .object({
    venueName: z.string().trim().max(150).optional(),
    venueType: VenueTypeEnum.optional().default('THEATER_DOLBY'),
    category: z.string().trim().max(50).optional(),
    title: z.string().trim().min(2, 'Event title is required').max(150, 'Title must be at most 150 characters'),
    description: z.string().trim().max(5000, 'Description must be at most 5000 characters').optional(),
    // required for non-cinema venues; cinemas derive startsAt from their earliest show
    startsAt: z.string().datetime('Must be a valid ISO datetime string').optional(),
    location: nullableTextSchema(300, 'Location').optional(),
    imageUrl: nullableHttpUrlSchema('Image').optional(),
    trailerUrl: nullableHttpUrlSchema('Trailer').optional(),
    // live rotating QR instead of a fixed one
    secureQr: z.boolean().optional(),
    pricing: PricingSchema.optional(), // tier -> priceCents override
    totalSeats: seatCountSchema,
    shows: z.array(CreateShowSchema).max(60, 'A cinema event can have at most 60 show timings').optional(),
    seatsPerRow: z
      .number()
      .int('Seats per row must be a whole number')
      .min(1, 'Seats per row must be at least 1')
      .max(MAX_SEATS_PER_ROW, `Seats per row can be at most ${MAX_SEATS_PER_ROW}`)
      .optional(),
    vipSeats: z.number().int('VIP seats must be a whole number').min(0, 'VIP seats cannot be negative').optional(),
    premiumSeats: z
      .number()
      .int('Premium seats must be a whole number')
      .min(0, 'Premium seats cannot be negative')
      .optional(),
  })
  .superRefine((val, ctx) => {
    if ((val.vipSeats ?? 0) + (val.premiumSeats ?? 0) > val.totalSeats) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'VIP + Premium seats cannot exceed the total number of seats',
        path: ['totalSeats'],
      });
    }

    const cinema = isCinemaVenueType(val.venueType) || val.category?.toUpperCase() === 'CINEMA';
    const shows = val.shows ?? [];
    if (cinema) {
      // legacy clients sent a single startsAt; treat it as the only show
      if (shows.length === 0 && !val.startsAt) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Add at least one show timing',
          path: ['shows'],
        });
      }
      const seen = new Set<number>();
      shows.forEach((s, i) => {
        const t = new Date(s.startsAt).getTime();
        if (seen.has(t)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Show timing #${i + 1} duplicates another show`,
            path: ['shows', i, 'startsAt'],
          });
        }
        seen.add(t);
      });
    } else {
      if (!val.startsAt) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Pick a start date and time',
          path: ['startsAt'],
        });
      }
      if (shows.length > 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Show timings are only available for cinema events',
          path: ['shows'],
        });
      }
    }
  });
export type CreateEventInput = z.infer<typeof CreateEventSchema>;

export const UpdateEventSchema = z
  .object({
    title: z.string().trim().min(2, 'Event title is required').max(150, 'Title must be at most 150 characters').optional(),
    description: nullableTextSchema(5000, 'Description').optional(),
    startsAt: z.string().datetime('Must be a valid ISO datetime string').optional(),
    venueName: z.string().trim().min(2, 'Venue name is required').max(150, 'Venue name must be at most 150 characters').optional(),
    location: nullableTextSchema(300, 'Location').optional(),
    imageUrl: nullableHttpUrlSchema('Image').optional(),
    trailerUrl: nullableHttpUrlSchema('Trailer').optional(),
    secureQr: z.boolean().optional(),
    pricing: PricingSchema.optional(),
    totalSeats: seatCountSchema.optional(),
    // optimistic lock timestamp to avoid overwriting concurrent edits
    expectedUpdatedAt: z.string().datetime().optional(),
    // must be true when changes affect customers who already bought tickets
    confirm: z.boolean().optional(),
  })
  .strict();
export type UpdateEventInput = z.infer<typeof UpdateEventSchema>;

export const HoldSeatsSchema = z.object({
  seatIds: z.array(z.string().uuid('Invalid seat ID')).min(1, 'Select at least one seat').max(6, 'Maximum 6 seats per hold'),
  showId: z.string().uuid('Invalid show ID').optional(),
});
export type HoldSeatsInput = z.infer<typeof HoldSeatsSchema>;

export const ReleaseSeatsSchema = z.object({
  seatIds: z.array(z.string().uuid('Invalid seat ID')).min(1, 'Select at least one seat').max(6, 'Maximum 6 seats per release'),
  showId: z.string().uuid('Invalid show ID').optional(),
});
export type ReleaseSeatsInput = z.infer<typeof ReleaseSeatsSchema>;

export const ConfirmOrderSchema = z.object({
  eventId: z.string().uuid('Invalid event ID'),
  seatIds: z.array(z.string().uuid('Invalid seat ID')).min(1, 'Select at least one seat').max(6),
  showId: z.string().uuid('Invalid show ID').optional(),
  idempotencyKey: z.string().uuid('Invalid idempotency key').optional(),
  promoCode: z.string().trim().min(1).max(24).optional(),
});
export type ConfirmOrderInput = z.infer<typeof ConfirmOrderSchema>;

export const PromoCodeValueSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9_-]{3,24}$/, 'Code must be 3–24 letters, numbers, hyphens, or underscores');

export const CreatePromoCodeSchema = z
  .object({
    code: PromoCodeValueSchema,
    discountType: z.enum(['PERCENT', 'FLAT']),
    discountValue: z.number().int().positive('Discount value must be greater than 0'),
    maxDiscountCents: z.number().int().positive().nullable().optional(),
    minOrderCents: z.number().int().min(0).default(0),
    maxUses: z.number().int().min(1, 'Usage limit must be at least 1').nullable().optional(),
    eventId: z.string().uuid('Invalid event ID').nullable().optional(),
    expiresAt: z.string().datetime('Must be a valid ISO datetime string').nullable().optional(),
  })
  .superRefine((val, ctx) => {
    if (val.discountType === 'PERCENT' && val.discountValue > 100) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Percentage discount cannot exceed 100%',
        path: ['discountValue'],
      });
    }
    if (val.discountType === 'FLAT' && val.discountValue > 10_000_000) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Flat discount is too large',
        path: ['discountValue'],
      });
    }
  });
export type CreatePromoCodeInput = z.infer<typeof CreatePromoCodeSchema>;

export const UpdatePromoCodeSchema = z.object({
  isActive: z.boolean(),
});
export type UpdatePromoCodeInput = z.infer<typeof UpdatePromoCodeSchema>;

export const ValidatePromoSchema = z.object({
  eventId: z.string().uuid('Invalid event ID'),
  subtotalCents: z.number().int().positive('Subtotal must be positive'),
  code: PromoCodeValueSchema,
});
export type ValidatePromoInput = z.infer<typeof ValidatePromoSchema>;

export const TransferTicketSchema = z.object({
  email: z.string().trim().toLowerCase().email('Enter a valid email address'),
});
export type TransferTicketInput = z.infer<typeof TransferTicketSchema>;

// copy an event to a new date. The title is optional ("Copy of ..." is used when it is empty)
export const DuplicateEventSchema = z.object({
  title: z.string().trim().min(2, 'Event title is required').max(150, 'Title must be at most 150 characters').optional(),
  startsAt: z.string().datetime('Must be a valid ISO datetime string'),
});
export type DuplicateEventInput = z.infer<typeof DuplicateEventSchema>;

export const CheckInSchema = z.object({
  qrToken: z.string().min(1, 'Token or Ticket ID is required'),
});
export type CheckInInput = z.infer<typeof CheckInSchema>;
