import { DiscountType } from '@prisma/client';
import { prisma } from '../db';
import { AppError } from '../errors';

export function computeDiscountCents(
  promo: { discountType: DiscountType; discountValue: number; maxDiscountCents: number | null },
  subtotalCents: number,
): number {
  if (subtotalCents <= 0) return 0;
  let discount =
    promo.discountType === 'PERCENT'
      ? Math.round((subtotalCents * promo.discountValue) / 100)
      : promo.discountValue;

  if (promo.discountType === 'PERCENT' && promo.maxDiscountCents && promo.maxDiscountCents > 0) {
    discount = Math.min(discount, promo.maxDiscountCents);
  }
  return Math.max(0, Math.min(subtotalCents, discount));
}

export async function resolvePromoForEvent(eventId: string, rawCode: string, subtotalCents: number) {
  const code = rawCode.trim().toUpperCase();
  if (!code) {
    throw new AppError(400, 'Enter a promo code');
  }

  const event = await prisma.event.findUnique({
    where: { id: eventId },
    select: { id: true, organizerId: true, status: true },
  });
  if (!event || event.status !== 'PUBLISHED') {
    throw new AppError(404, 'Event not found or not open for booking');
  }
  if (!event.organizerId) {
    throw new AppError(404, 'Promo code not found');
  }

  const promo = await prisma.promoCode.findUnique({
    where: { organizerId_code: { organizerId: event.organizerId, code } },
  });
  if (!promo) {
    throw new AppError(404, 'Promo code not found');
  }
  if (!promo.isActive) {
    throw new AppError(400, 'This promo code is currently inactive');
  }
  if (promo.eventId && promo.eventId !== eventId) {
    throw new AppError(400, 'This promo code is only valid for a different event');
  }
  if (promo.expiresAt && promo.expiresAt.getTime() <= Date.now()) {
    throw new AppError(400, 'This promo code has expired');
  }
  if (promo.maxUses !== null && promo.usedCount >= promo.maxUses) {
    throw new AppError(409, 'This promo code has reached its usage limit');
  }
  if (subtotalCents < promo.minOrderCents) {
    const minRupees = (promo.minOrderCents / 100).toLocaleString('en-IN', {
      minimumFractionDigits: promo.minOrderCents % 100 === 0 ? 0 : 2,
      maximumFractionDigits: 2,
    });
    throw new AppError(400, `Minimum order of ₹${minRupees} is required for ${promo.code}`);
  }

  const discountCents = computeDiscountCents(promo, subtotalCents);
  const totalCents = Math.max(0, subtotalCents - discountCents);

  return { promo, discountCents, totalCents };
}
