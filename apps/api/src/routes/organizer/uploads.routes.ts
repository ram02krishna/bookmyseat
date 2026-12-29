import crypto from 'crypto';
import { Router, Request, Response, NextFunction } from 'express';
import { config } from '../../config';
import { AppError } from '../../errors';

export const organizerUploadsRouter = Router();

organizerUploadsRouter.get('/uploads/cloudinary-status', (_req: Request, res: Response) => {
  const configured = Boolean(
    config.CLOUDINARY_CLOUD_NAME && config.CLOUDINARY_API_KEY && config.CLOUDINARY_API_SECRET
  );
  res.status(200).json({ configured });
});

organizerUploadsRouter.post('/uploads/poster-signature', (_req: Request, res: Response, next: NextFunction) => {
  if (!config.CLOUDINARY_CLOUD_NAME || !config.CLOUDINARY_API_KEY || !config.CLOUDINARY_API_SECRET) {
    return next(
      new AppError(
        503,
        'Cloudinary upload is not configured yet. Add CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET to .env, or paste an image URL.'
      )
    );
  }

  const timestamp = Math.floor(Date.now() / 1000);
  const folder = config.CLOUDINARY_UPLOAD_FOLDER;
  const toSign = `folder=${folder}&timestamp=${timestamp}${config.CLOUDINARY_API_SECRET}`;
  const signature = crypto.createHash('sha1').update(toSign).digest('hex');

  res.status(200).json({
    cloudName: config.CLOUDINARY_CLOUD_NAME,
    apiKey: config.CLOUDINARY_API_KEY,
    timestamp,
    folder,
    signature,
  });
});
