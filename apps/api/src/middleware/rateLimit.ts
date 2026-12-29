import { Request, Response, NextFunction } from 'express';
import { AppError } from '../errors';
import { redisConnection } from '../redis';

interface Bucket {
  count: number;
  resetAt: number;
}

const MAX_LOCAL_BUCKETS = 10_000;
const RATE_LIMIT_LUA = `
local current = redis.call('INCR', KEYS[1])
if current == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
elseif redis.call('PTTL', KEYS[1]) == -1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
return current
`;

// simple fixed-window limiter (keyed by IP + route)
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
      const count = Number(await redisConnection.eval(RATE_LIMIT_LUA, 1, redisKey, options.windowMs));
      if (count > options.max) {
        return next(new AppError(429, options.message ?? 'Too many attempts. Please wait a moment and try again.'));
      }
      return next();
    } catch {
      // Redis outages must not disable the API; keep a bounded process-local fallback.
      const now = Date.now();
      const bucket = localBuckets.get(key);
      if (!bucket || bucket.resetAt <= now) {
        if (!bucket && localBuckets.size >= MAX_LOCAL_BUCKETS) {
          const oldest = localBuckets.keys().next().value;
          if (oldest !== undefined) localBuckets.delete(oldest);
        }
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
