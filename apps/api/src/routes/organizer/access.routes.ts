import { Router, Request, Response, NextFunction } from 'express';
import { Prisma, Role } from '@prisma/client';
import { InviteSchema } from '@repo/shared';
import { prisma } from '../../db';
import { validateBody } from '../../middleware/validate';
import { requireOwner } from '../../middleware/auth';
import { AppError } from '../../errors';
import { sendInviteEmail } from '../../services/email.service';
import { logger } from '../../logger';

export const organizerAccessRouter = Router();

const INVITE_DAYS = 7;

// pending = not used yet and not expired
function pendingInvites(where: Prisma.InviteWhereInput) {
  return prisma.invite.findMany({
    where: { ...where, usedAt: null, expiresAt: { gt: new Date() } },
    select: { id: true, email: true, role: true, expiresAt: true, createdAt: true },
    orderBy: { createdAt: 'desc' },
  });
}

// saves an invite and sends the email. Shared by the staff and organizer invite routes
async function createInvite(email: string, role: Role, invitedBy: { id: string; email: string }) {
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing && existing.role !== Role.CUSTOMER) {
    throw new AppError(409, 'This person already has a staff or organizer role');
  }

  const alreadyInvited = await prisma.invite.findFirst({
    where: { email, role, invitedById: invitedBy.id, usedAt: null, expiresAt: { gt: new Date() } },
  });
  if (alreadyInvited) {
    throw new AppError(409, 'An invite for this email is already waiting');
  }

  const invite = await prisma.invite.create({
    data: {
      email,
      role,
      invitedById: invitedBy.id,
      expiresAt: new Date(Date.now() + INVITE_DAYS * 24 * 60 * 60 * 1000),
    },
    select: { id: true, email: true, role: true, expiresAt: true, createdAt: true },
  });

  sendInviteEmail({
    toEmail: email,
    role: role === Role.ORGANIZER ? 'ORGANIZER' : 'STAFF',
    invitedByEmail: invitedBy.email,
  }).catch((err) => logger.error(err, 'Error in sendInviteEmail'));

  return invite;
}

// List my staff and the invites that are still waiting
organizerAccessRouter.get('/staff', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const myId = req.user!.userId;

    const staff = await prisma.user.findMany({
      where: { role: Role.STAFF, staffOfId: myId },
      select: { id: true, email: true, role: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
    });
    const invites = await pendingInvites({ role: Role.STAFF, invitedById: myId });

    res.status(200).json({ staff, invites });
  } catch (err) {
    next(err);
  }
});

// Invite someone as gate staff. They get the role when they sign in with this email.
organizerAccessRouter.post(
  '/staff',
  validateBody(InviteSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const email = String(req.body.email).trim().toLowerCase();
      const invite = await createInvite(email, Role.STAFF, { id: req.user!.userId, email: req.user!.email });
      res.status(201).json({ message: 'Staff invite created', invite });
    } catch (err) {
      next(err);
    }
  }
);

// Cancel an invite that has not been used yet
organizerAccessRouter.delete('/staff/invites/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { count } = await prisma.invite.deleteMany({
      where: { id: String(req.params.id), role: Role.STAFF, invitedById: req.user!.userId, usedAt: null },
    });
    if (count === 0) {
      return next(new AppError(404, 'Invite not found'));
    }
    res.status(200).json({ message: 'Invite cancelled' });
  } catch (err) {
    next(err);
  }
});

// Take scanner access away. The account stays as a normal customer so their own tickets are not lost.
organizerAccessRouter.delete('/staff/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = String(req.params.id);

    const staffUser = await prisma.user.findFirst({
      where: { id, role: Role.STAFF, staffOfId: req.user!.userId },
    });

    if (!staffUser) {
      return next(new AppError(404, 'Staff account not found'));
    }

    await prisma.user.update({
      where: { id },
      data: { role: Role.CUSTOMER, staffOfId: null },
    });

    res.status(200).json({ message: 'Staff access removed' });
  } catch (err) {
    next(err);
  }
});

// ---- owner only: who is allowed to be an organizer ----

// List organizers and the organizer invites that are still waiting
organizerAccessRouter.get('/organizers', requireOwner, async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const organizers = await prisma.user.findMany({
      where: { role: Role.ORGANIZER },
      select: { id: true, email: true, createdAt: true },
      orderBy: { createdAt: 'asc' },
    });
    const invites = await pendingInvites({ role: Role.ORGANIZER });

    res.status(200).json({ organizers, invites });
  } catch (err) {
    next(err);
  }
});

// Invite a new organizer. They get the role when they sign in with this email.
organizerAccessRouter.post(
  '/organizers/invite',
  requireOwner,
  validateBody(InviteSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const email = String(req.body.email).trim().toLowerCase();
      const invite = await createInvite(email, Role.ORGANIZER, { id: req.user!.userId, email: req.user!.email });
      res.status(201).json({ message: 'Organizer invite created', invite });
    } catch (err) {
      next(err);
    }
  }
);

organizerAccessRouter.delete(
  '/organizers/invites/:id',
  requireOwner,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { count } = await prisma.invite.deleteMany({
        where: { id: String(req.params.id), role: Role.ORGANIZER, usedAt: null },
      });
      if (count === 0) {
        return next(new AppError(404, 'Invite not found'));
      }
      res.status(200).json({ message: 'Invite cancelled' });
    } catch (err) {
      next(err);
    }
  }
);
