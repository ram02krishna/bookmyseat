import { Router, Request, Response, NextFunction } from 'express';
import { Prisma } from '@prisma/client';
import { CreatePromoCodeSchema, UpdatePromoCodeSchema } from '@repo/shared';
import { prisma } from '../../db';
import { validateBody } from '../../middleware/validate';
import { AppError } from '../../errors';
import { parsePagination } from '../../lib/pagination';

export const organizerPromosRouter = Router();

organizerPromosRouter.get('/promos', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { limit, offset } = parsePagination(req.query as Record<string, unknown>);
    const where = { organizerId: req.user!.userId };

    const [promos, total] = await Promise.all([
      prisma.promoCode.findMany({
        where,
        include: { event: { select: { id: true, title: true } } },
        orderBy: { createdAt: 'desc' },
        ...(limit !== undefined ? { take: limit, skip: offset } : {}),
      }),
      prisma.promoCode.count({ where }),
    ]);

    res.status(200).json({
      promos,
      ...(limit !== undefined ? { pagination: { total, limit, offset, hasMore: offset + promos.length < total } } : {}),
    });
  } catch (err) {
    next(err);
  }
});

organizerPromosRouter.post(
  '/promos',
  validateBody(CreatePromoCodeSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const organizerId = req.user!.userId;
      const { code, discountType, discountValue, maxDiscountCents, minOrderCents, maxUses, eventId, expiresAt } =
        req.body;

      if (eventId) {
        const owned = await prisma.event.findFirst({
          where: { id: eventId, organizerId },
          select: { id: true },
        });
        if (!owned) {
          return next(new AppError(404, 'Event not found'));
        }
      }

      if (expiresAt && new Date(expiresAt).getTime() <= Date.now()) {
        return next(new AppError(400, 'Expiry date must be in the future'));
      }

      try {
        const promo = await prisma.promoCode.create({
          data: {
            organizerId,
            eventId: eventId || null,
            code,
            discountType,
            discountValue,
            maxDiscountCents: maxDiscountCents ?? null,
            minOrderCents,
            maxUses: maxUses ?? null,
            expiresAt: expiresAt ? new Date(expiresAt) : null,
          },
          include: { event: { select: { id: true, title: true } } },
        });
        res.status(201).json({ promo });
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          return next(new AppError(409, `Promo code ${code} already exists`));
        }
        throw err;
      }
    } catch (err) {
      next(err);
    }
  }
);

organizerPromosRouter.patch(
  '/promos/:id',
  validateBody(UpdatePromoCodeSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = String(req.params.id);
      const updated = await prisma.promoCode.updateMany({
        where: { id, organizerId: req.user!.userId },
        data: { isActive: req.body.isActive },
      });
      if (updated.count === 0) {
        return next(new AppError(404, 'Promo code not found'));
      }
      res.status(200).json({ message: 'Promo code updated' });
    } catch (err) {
      next(err);
    }
  }
);

organizerPromosRouter.delete('/promos/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { count } = await prisma.promoCode.deleteMany({
      where: { id: String(req.params.id), organizerId: req.user!.userId },
    });
    if (count === 0) {
      return next(new AppError(404, 'Promo code not found'));
    }
    res.status(200).json({ message: 'Promo code deleted' });
  } catch (err) {
    next(err);
  }
});
