import { Request, Response, NextFunction } from 'express';
import { AppError } from '../errors';
import { redisConnection } from '../redis';

interface Bucket {
  count: number;
  resetAt: number;
}

// simple per-process fixed-window limiter (keyed by IP + route)
export function rateLimit(options: { windowMs: number; max: number; message?: string }) {
  const localBuckets = new Map<string, Bucket>();

  setInterval(() => {
    const now = Date.now();
    for (const [key, bucket] of localBuckets) {
      if (bucket.resetAt <= now) localBuckets.delete(key);
    }
  }, options.windowMs).unref();

  return async (req: Request, _res: Response, next: NextFunction) => {
    const key = `${req.ip}:${req.baseUrl}${req.path}`;
    const redisKey = `rate_limit:${Buffer.from(key).toString('base64url')}`;

    try {
      const count = await redisConnection.incr(redisKey);
      if (count === 1) {
        await redisConnection.pexpire(redisKey, options.windowMs);
      }
      if (count > options.max) {
        return next(new AppError(429, options.message ?? 'Too many attempts. Please wait a moment and try again.'));
      }
      return next();
    } catch {
      // Redis outages must not disable the API; keep a bounded process-local fallback.
      const now = Date.now();
      const bucket = localBuckets.get(key);
      if (!bucket || bucket.resetAt <= now) {
        localBuckets.set(key, { count: 1, resetAt: now + options.windowMs });
        return next();
      }
      bucket.count += 1;
      if (bucket.count > options.max) {
        return next(new AppError(429, options.message ?? 'Too many attempts. Please wait a moment and try again.'));
      }
      next();
    }
  };
}
