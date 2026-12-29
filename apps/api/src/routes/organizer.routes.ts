import { Router } from 'express';
import { Role } from '@prisma/client';
import { requireAuth, requireRole } from '../middleware/auth';
import { organizerEventsRouter } from './organizer/events.routes';
import { organizerAnalyticsRouter } from './organizer/analytics.routes';
import { organizerAccessRouter } from './organizer/access.routes';
import { organizerPromosRouter } from './organizer/promos.routes';
import { organizerUploadsRouter } from './organizer/uploads.routes';

export const organizerRouter = Router();

// Require organizer role for all routes in this router
organizerRouter.use(requireAuth, requireRole([Role.ORGANIZER]));

organizerRouter.use(organizerEventsRouter);
organizerRouter.use(organizerAnalyticsRouter);
organizerRouter.use(organizerAccessRouter);
organizerRouter.use(organizerPromosRouter);
organizerRouter.use(organizerUploadsRouter);
