import crypto from 'crypto';
import { Router, Request, Response, NextFunction } from 'express';
import bcrypt from 'bcryptjs';
import { prisma } from '../db';
import { validateBody } from '../middleware/validate';
import {
  LoginSchema,
  GoogleLoginSchema,
  SendOtpRegisterSchema,
  VerifyOtpRegisterSchema,
  ForgotPasswordSchema,
  ResetPasswordSchema,
} from '@repo/shared';
import { AppError } from '../errors';
import { signToken, requireAuth, isOwnerEmail } from '../middleware/auth';
import { config } from '../config';
import { Role, User } from '@prisma/client';
import { OAuth2Client } from 'google-auth-library';
import { claimPendingTransfers } from '../services/ticketTransfer.service';
import { logger } from '../logger';
import { redisConnection } from '../redis';
import { sendOtpEmail } from '../services/email.service';
import { rateLimit } from '../middleware/rateLimit';

export const authRouter = Router();

const isProduction = config.NODE_ENV === 'production';

const COOKIE_OPTIONS = {
  httpOnly: true,
  secure: isProduction,
  sameSite: (isProduction ? 'none' : 'lax') as 'none' | 'lax',
  maxAge: 7 * 24 * 60 * 60 * 1000,
};

// use crypto.randomInt instead of Math.random for OTPs
function generateOtp(): string {
  return crypto.randomInt(100000, 1000000).toString();
}

const MAX_OTP_ATTEMPTS = 5;

// dummy hash so unknown-email logins take roughly the same time as real ones
const DUMMY_PASSWORD_HASH = bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), 10);

function codesMatch(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

// drop the OTP after too many wrong guesses
async function registerFailedAttempt(codeKey: string): Promise<void> {
  const attemptsKey = `${codeKey}:attempts`;
  const attempts = await redisConnection.incr(attemptsKey);
  if (attempts === 1) await redisConnection.expire(attemptsKey, 600);
  if (attempts >= MAX_OTP_ATTEMPTS) {
    await redisConnection.del(codeKey, attemptsKey);
  }
}

const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 30 });
const codeSendLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 8, message: 'Too many codes requested. Try again in a few minutes.' });
// skip rate limiting on /me and /logout since the UI polls them constantly
authRouter.use((req, res, next) =>
  req.method === 'GET' || req.path === '/logout' ? next() : authLimiter(req, res, next),
);

const googleClient = new OAuth2Client(config.GOOGLE_CLIENT_ID);

// if this email has a pending invite, give the user the invited role.
// organizers never get downgraded, and an invite for a staff member links them to the organizer who sent it
async function applyInvite(user: User): Promise<User> {
  if (user.role === Role.ORGANIZER) return user;

  const invites = await prisma.invite.findMany({
    where: { email: user.email, usedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: 'desc' },
  });
  if (invites.length === 0) return user;

  // an organizer invite wins over a staff invite
  const invite = invites.find((i) => i.role === Role.ORGANIZER) ?? invites[0]!;

  const [, updated] = await prisma.$transaction([
    prisma.invite.updateMany({
      where: { id: { in: invites.map((i) => i.id) } },
      data: { usedAt: new Date() },
    }),
    prisma.user.update({
      where: { id: user.id },
      data: {
        role: invite.role,
        staffOfId: invite.role === Role.STAFF ? invite.invitedById : null,
      },
    }),
  ]);
  return updated;
}

// everything that should happen once we know who the person is (their email is verified at this point)
async function afterSignIn(user: User): Promise<User> {
  const updated = await applyInvite(user);
  // tickets that friends sent to this email before the account existed
  await claimPendingTransfers(updated).catch((err) => logger.error(err, 'Could not claim ticket transfers'));
  return updated;
}

function publicUser(user: User) {
  return { id: user.id, email: user.email, role: user.role, name: user.name, isOwner: user.role === Role.ORGANIZER && isOwnerEmail(user.email) };
}

// 1. Send OTP for Registration
authRouter.post(
  '/register/send-otp',
  codeSendLimiter,
  validateBody(SendOtpRegisterSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const email = req.body.email.trim().toLowerCase();
      const { password } = req.body;

      const existing = await prisma.user.findUnique({ where: { email } });
      if (existing) {
        return next(new AppError(409, 'Email already registered. Please sign in instead.'));
      }

      const passwordHash = await bcrypt.hash(password, 10);
      const otp = generateOtp();

      await redisConnection.setex(
        `reg_otp:${email}`,
        600,
        JSON.stringify({ otp, passwordHash })
      );

      const emailResult = await sendOtpEmail({
        toEmail: email,
        otp,
        purpose: 'signup',
      });

      const responsePayload: { message: string; email: string; devOtp?: string } = {
        message: 'Verification code sent to your email',
        email,
      };

      if (!isProduction) {
        responsePayload.devOtp = otp;
        if (!emailResult.success) {
          responsePayload.message = `[Dev Mode] Verification code is ${otp} (Email not sent: ${emailResult.error || 'Resend sandbox restricted'})`;
        }
      } else if (!emailResult.success) {
        if (emailResult.isSandboxRestriction) {
          return next(
            new AppError(
              403,
              'Resend Sandbox restriction: Test emails can only be sent to the verified Resend account owner email. To send to any recipient, verify your domain at resend.com/domains or configure RESEND_FROM_EMAIL.'
            )
          );
        }
        return next(
          new AppError(
            500,
            `Unable to send verification email: ${emailResult.error || 'Email service error'}. Please try again later.`
          )
        );
      }

      return res.status(200).json(responsePayload);
    } catch (err) {
      next(err);
    }
  }
);

// 2. Verify OTP & Complete Registration
authRouter.post(
  '/register/verify-otp',
  validateBody(VerifyOtpRegisterSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const email = req.body.email.trim().toLowerCase();
      const { otp } = req.body;

      const cachedData = await redisConnection.get(`reg_otp:${email}`);
      if (!cachedData) {
        return next(
          new AppError(400, 'Verification code expired or not found. Please request a new code.')
        );
      }

      const { otp: storedOtp, passwordHash } = JSON.parse(cachedData);
      if (!codesMatch(storedOtp, otp)) {
        await registerFailedAttempt(`reg_otp:${email}`);
        return next(new AppError(400, 'Invalid verification code. Please check and try again.'));
      }

      const existing = await prisma.user.findUnique({ where: { email } });
      if (existing) {
        await redisConnection.del(`reg_otp:${email}`);
        return next(new AppError(409, 'Email already registered. Please sign in.'));
      }

      let user;
      try {
        user = await prisma.user.create({
          data: {
            email,
            passwordHash,
            role: Role.CUSTOMER,
          },
        });
      } catch (err: any) {
        if (err?.code === 'P2002') {
          await redisConnection.del(`reg_otp:${email}`, `reg_otp:${email}:attempts`);
          return next(new AppError(409, 'Email already registered. Please sign in.'));
        }
        throw err;
      }
      // the email is verified by the code, so a pending invite for it can be used now
      user = await afterSignIn(user);

      await redisConnection.del(`reg_otp:${email}`, `reg_otp:${email}:attempts`);

      const token = signToken({
        userId: user.id,
        email: user.email,
        role: user.role,
      });

      res.cookie('token', token, COOKIE_OPTIONS);
      return res.status(201).json({
        user: publicUser(user),
        message: 'Account verified and created successfully',
      });
    } catch (err) {
      next(err);
    }
  }
);

// 3. Forgot Password - Send OTP
authRouter.post(
  '/forgot-password',
  codeSendLimiter,
  validateBody(ForgotPasswordSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const email = req.body.email.trim().toLowerCase();

      const user = await prisma.user.findUnique({ where: { email } });
      if (!user) {
        return next(
          new AppError(404, 'Account with this email does not exist. Please create an account first.')
        );
      }

      const otp = generateOtp();
      await redisConnection.setex(
        `pwd_reset:${email}`,
        600,
        JSON.stringify({ otp, userId: user.id })
      );

      const emailResult = await sendOtpEmail({
        toEmail: email,
        otp,
        purpose: 'reset',
      });

      const responsePayload: { message: string; email: string; devOtp?: string } = {
        message: 'Password reset code sent to your email',
        email,
      };

      if (!isProduction) {
        responsePayload.devOtp = otp;
        if (!emailResult.success) {
          responsePayload.message = `[Dev Mode] Password reset code is ${otp} (Email not sent: ${emailResult.error || 'Resend sandbox restricted'})`;
        }
      } else if (!emailResult.success) {
        if (emailResult.isSandboxRestriction) {
          return next(
            new AppError(
              403,
              'Resend Sandbox restriction: Test emails can only be sent to the verified Resend account owner email. To send to any recipient, verify your domain at resend.com/domains or configure RESEND_FROM_EMAIL.'
            )
          );
        }
        return next(
          new AppError(
            500,
            `Unable to send reset email: ${emailResult.error || 'Email service error'}. Please try again later.`
          )
        );
      }

      return res.status(200).json(responsePayload);
    } catch (err) {
      next(err);
    }
  }
);

// 4. Reset Password with OTP
authRouter.post(
  '/reset-password',
  validateBody(ResetPasswordSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const email = req.body.email.trim().toLowerCase();
      const { otp, newPassword } = req.body;

      const cached = await redisConnection.get(`pwd_reset:${email}`);
      if (!cached) {
        return next(
          new AppError(400, 'Reset code expired or not found. Please request a new code.')
        );
      }

      const { otp: storedOtp } = JSON.parse(cached);
      if (!codesMatch(storedOtp, otp)) {
        await registerFailedAttempt(`pwd_reset:${email}`);
        return next(new AppError(400, 'Invalid verification code. Please check and try again.'));
      }

      const passwordHash = await bcrypt.hash(newPassword, 10);
      let updatedUser;
      try {
        updatedUser = await prisma.user.update({
          where: { email },
          data: { passwordHash },
        });
      } catch (err: any) {
        if (err.code === 'P2025') {
          return next(new AppError(404, 'Account no longer exists. Please sign in or register.'));
        }
        throw err;
      }

      await redisConnection.del(`pwd_reset:${email}`, `pwd_reset:${email}:attempts`);
      updatedUser = await afterSignIn(updatedUser);

      const token = signToken({
        userId: updatedUser.id,
        email: updatedUser.email,
        role: updatedUser.role,
      });

      res.cookie('token', token, COOKIE_OPTIONS);
      return res.status(200).json({
        message: 'Password successfully reset. You are now signed in.',
        user: publicUser(updatedUser),
      });
    } catch (err) {
      next(err);
    }
  }
);

// Login
authRouter.post(
  '/login',
  validateBody(LoginSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const email = req.body.email.trim().toLowerCase();
      const { password } = req.body;

      let user = await prisma.user.findUnique({ where: { email } });
      // google-only accounts have no password, so they can't log in here
      if (!user || !user.passwordHash) {
        await bcrypt.compare(password, DUMMY_PASSWORD_HASH);
        return next(new AppError(401, 'Invalid email or password'));
      }

      const isMatch = await bcrypt.compare(password, user.passwordHash);
      if (!isMatch) {
        return next(new AppError(401, 'Invalid email or password'));
      }

      user = await afterSignIn(user);

      const token = signToken({
        userId: user.id,
        email: user.email,
        role: user.role,
      });

      res.cookie('token', token, COOKIE_OPTIONS);
      return res.status(200).json({ user: publicUser(user) });
    } catch (err) {
      next(err);
    }
  }
);

// Sign in / sign up with Google. The browser sends the ID token it got from Google,
// we check it and then use our own cookie, same as a password login.
authRouter.post(
  '/google',
  validateBody(GoogleLoginSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!config.GOOGLE_CLIENT_ID) {
        return next(new AppError(503, 'Google sign-in is not set up on this server'));
      }

      let info;
      try {
        const ticket = await googleClient.verifyIdToken({
          idToken: req.body.credential,
          audience: config.GOOGLE_CLIENT_ID,
        });
        info = ticket.getPayload();
      } catch {
        return next(new AppError(401, 'Invalid Google sign-in. Please try again.'));
      }

      // never trust an email that Google has not verified
      if (!info?.email || !info.email_verified) {
        return next(new AppError(401, 'Your Google email address is not verified'));
      }
      const email = info.email.trim().toLowerCase();

      let user = await prisma.user.findUnique({ where: { email } });

      if (!user) {
        // brand new person: always a customer, an invite below can change that
        user = await prisma.user.create({
          data: { email, googleId: info.sub, name: info.name ?? null, role: Role.CUSTOMER },
        });
      } else if (!user.googleId) {
        // they already had a password account with this email, so link Google to it
        user = await prisma.user.update({
          where: { id: user.id },
          data: { googleId: info.sub, name: user.name ?? info.name ?? null },
        });
      } else if (user.googleId !== info.sub) {
        return next(new AppError(401, 'This email is linked to a different Google account'));
      }

      user = await afterSignIn(user);

      const token = signToken({
        userId: user.id,
        email: user.email,
        role: user.role,
      });

      res.cookie('token', token, COOKIE_OPTIONS);
      return res.status(200).json({ user: publicUser(user) });
    } catch (err) {
      next(err);
    }
  }
);

// Logout
authRouter.post('/logout', (_req: Request, res: Response) => {
  res.clearCookie('token', COOKIE_OPTIONS);
  return res.status(200).json({ message: 'Logged out successfully' });
});

// Current user profile
authRouter.get('/me', requireAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user!.userId },
      select: { id: true, email: true, name: true, role: true, createdAt: true },
    });

    if (!user) {
      return next(new AppError(404, 'User not found'));
    }

    return res.status(200).json({
      user: { ...user, isOwner: user.role === Role.ORGANIZER && isOwnerEmail(user.email) },
    });
  } catch (err) {
    next(err);
  }
});
