import http from 'http';
import { app } from './app';
import { config } from './config';
import { logger } from './logger';
import { initSocket, closeSocketAdapter } from './socket';
import { startHoldExpiryWorker } from './jobs/holdExpiry.worker';
import { startPeriodicCleanup } from './jobs/cleanup.job';
import { redisConnection } from './redis';
import { ensureDefaultOrganizer } from './services/organizerInit.service';
import { prisma } from './db';

const server = http.createServer(app);

// Initialize Socket.IO
const io = initSocket(server);

// Start BullMQ worker & periodic DB cleanup
let worker: ReturnType<typeof startHoldExpiryWorker> | null = null;
try {
  worker = startHoldExpiryWorker();
} catch (err: any) {
  logger.warn('BullMQ worker disabled (periodic DB cleanup will handle hold release)');
}
const stopCleanup = startPeriodicCleanup(60000);

server.listen(config.PORT, async () => {
  logger.info(`API server running on http://localhost:${config.PORT}`);
  await ensureDefaultOrganizer();
});

let shuttingDown = false;

async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info('Shutting down API server...');

  // force exit if sockets hang during shutdown
  const forceExit = setTimeout(() => process.exit(1), 10000);
  forceExit.unref();

  stopCleanup();
  if (worker && typeof worker.close === 'function') {
    await worker.close().catch(() => null);
  }

  // drain ws connections first, then close Redis adapter clients and HTTP server
  io.close(async () => {
    await closeSocketAdapter();
    await redisConnection.quit().catch(() => null);
    await prisma.$disconnect().catch(() => null);
    logger.info('Server closed');
    process.exit(0);
  });
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
