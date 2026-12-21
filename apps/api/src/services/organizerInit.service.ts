import bcrypt from 'bcryptjs';
import { prisma } from '../db';
import { config } from '../config';
import { logger } from '../logger';
import { Role } from '@prisma/client';

export async function ensureDefaultOrganizer() {
  try {
    const email = config.ORGANIZER_EMAIL.trim().toLowerCase();
    const configuredOrganizer = await prisma.user.findUnique({ where: { email } });

    if (configuredOrganizer) {
      if (configuredOrganizer.role !== Role.ORGANIZER) {
        await prisma.user.update({
          where: { id: configuredOrganizer.id },
          data: { role: Role.ORGANIZER },
        });
        logger.info(`Promoted configured account ${email} to Organizer`);
      } else {
        logger.info(`Organizer account verified: ${configuredOrganizer.email}`);
      }
      await assignOrphanEvents(configuredOrganizer.id);
      return;
    }

    // Create the sole default organizer account
    const passwordHash = await bcrypt.hash(config.ORGANIZER_PASSWORD, 10);
    const organizer = await prisma.user.create({
      data: {
        email,
        passwordHash,
        role: Role.ORGANIZER,
      },
    });

    logger.info(`Created default single Organizer account: ${organizer.email}`);
    await assignOrphanEvents(organizer.id);
  } catch (err: any) {
    logger.error(err, 'Failed to ensure default organizer account');
  }
}

// adopt any ownerless legacy events
async function assignOrphanEvents(organizerId: string) {
  const { count } = await prisma.event.updateMany({
    where: { organizerId: null },
    data: { organizerId },
  });
  if (count > 0) logger.info(`Assigned ${count} ownerless event(s) to organizer ${organizerId}`);
}
