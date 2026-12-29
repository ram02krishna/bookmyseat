import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { Role } from '@prisma/client';
import { config } from '../config';
import { prisma } from '../db';
import { AppError } from '../errors';

export interface TokenPayload {
  userId: string;
  email: string;
  role: Role;
}

declare global {
  namespace Express {
    interface Request {
      user?: TokenPayload;
    }
  }
}

export function signToken(payload: TokenPayload): string {
  return jwt.sign(payload, config.JWT_SECRET, { expiresIn: '7d' });
}

export function attachUser(req: Request, _res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  const bearerToken =
    authHeader && /^Bearer\s+/i.test(authHeader)
      ? authHeader.replace(/^Bearer\s+/i, '').trim()
      : undefined;
  const token = req.cookies?.token || bearerToken;

  if (!token) {
    return next();
  }

  try {
    const decoded = jwt.verify(token, config.JWT_SECRET) as TokenPayload;
    req.user = decoded;
  } catch {
  }

  next();
}

// refresh role and email from DB so stale JWT claims don't stick around
async function loadCurrentUser(req: Request, res: Response) {
  const user = await prisma.user.findUnique({
    where: { id: req.user!.userId },
    select: { id: true, email: true, role: true },
  });

  if (!user) {
    const isProduction = config.NODE_ENV === 'production';
    res.clearCookie('token', {
      httpOnly: true,
      secure: isProduction,
      sameSite: isProduction ? 'none' : 'lax',
    });
    req.user = undefined;
    throw new AppError(401, 'Session invalid or account no longer exists. Please sign in again.');
  }

  req.user!.role = user.role;
  req.user!.email = user.email;
  return user;
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!req.user) {
    return next(new AppError(401, 'Authentication required'));
  }

  loadCurrentUser(req, res)
    .then(() => next())
    .catch(next);
}

export function requireRole(allowedRoles: Role[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      return next(new AppError(401, 'Authentication required'));
    }

    // role was already refreshed by requireAuth
    if (!allowedRoles.includes(req.user.role)) {
      return next(new AppError(403, 'Permission denied'));
    }
    next();
  };
}

// the owner is the organizer account made from ORGANIZER_EMAIL, only they can invite new organizers
export function isOwnerEmail(email: string): boolean {
  return email.trim().toLowerCase() === config.ORGANIZER_EMAIL.trim().toLowerCase();
}

export function requireOwner(req: Request, _res: Response, next: NextFunction) {
  if (!req.user) {
    return next(new AppError(401, 'Authentication required'));
  }
  if (req.user.role !== Role.ORGANIZER || !isOwnerEmail(req.user.email)) {
    return next(new AppError(403, 'Only the owner account can do this'));
  }
  next();
}
