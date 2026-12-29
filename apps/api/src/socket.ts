import { Server as HttpServer } from 'http';
import { Server, Socket } from 'socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import { logger } from './logger';
import { isOriginAllowed } from './cors';
import { redisConnection } from './redis';

let io: Server | null = null;
let pubClient: ReturnType<typeof redisConnection.duplicate> | null = null;
let subClient: ReturnType<typeof redisConnection.duplicate> | null = null;

export function initSocket(httpServer: HttpServer): Server {
  io = new Server(httpServer, {
    cors: {
      origin: (origin, callback) => {
        if (isOriginAllowed(origin)) {
          callback(null, true);
        } else {
          callback(new Error(`Origin ${origin} not allowed by CORS`));
        }
      },
      credentials: true,
    },
  });

  // Wire Redis pub/sub adapter so room broadcasts span multiple API instances
  try {
    pubClient = redisConnection.duplicate();
    subClient = redisConnection.duplicate();
    pubClient.on('error', (err: any) => logger.warn({ msg: err?.message }, 'Socket.IO Redis pub error'));
    subClient.on('error', (err: any) => logger.warn({ msg: err?.message }, 'Socket.IO Redis sub error'));
    io.adapter(createAdapter(pubClient, subClient));
    logger.info('Socket.IO Redis adapter enabled');
  } catch (err: any) {
    logger.warn({ msg: err?.message }, 'Socket.IO Redis adapter disabled (using in-memory adapter)');
  }

  io.on('connection', (socket: Socket) => {
    logger.info(`Client connected to socket: ${socket.id}`);

    // Join room for specific event
    socket.on('join:event', (eventId: unknown) => {
      if (typeof eventId !== 'string' || eventId.length === 0 || eventId.length > 64) return;
      socket.join(`event:${eventId}`);
      logger.info(`Socket ${socket.id} joined room event:${eventId}`);
    });

    // Leave event room
    socket.on('leave:event', (eventId: unknown) => {
      if (typeof eventId !== 'string' || eventId.length === 0 || eventId.length > 64) return;
      socket.leave(`event:${eventId}`);
      logger.info(`Socket ${socket.id} left room event:${eventId}`);
    });

    socket.on('disconnect', () => {
      logger.info(`Client disconnected: ${socket.id}`);
    });
  });

  return io;
}

export async function closeSocketAdapter(): Promise<void> {
  await Promise.all([
    pubClient?.quit().catch(() => null),
    subClient?.quit().catch(() => null),
  ]);
  pubClient = null;
  subClient = null;
}

export function getIO(): Server {
  if (!io) {
    throw new Error('Socket.IO has not been initialized');
  }
  return io;
}

export function broadcastSeatsHeld(eventId: string, data: { seatIds: string[]; heldByUserId: string; holdExpiresAt: string; showId?: string }) {
  if (io) {
    io.to(`event:${eventId}`).emit('seats:held', data);
  }
}

export function broadcastSeatsReleased(eventId: string, data: { seatIds: string[]; showId?: string }) {
  if (io) {
    io.to(`event:${eventId}`).emit('seats:released', data);
  }
}

export function broadcastSeatsSold(eventId: string, data: { seatIds: string[]; showId?: string }) {
  if (io) {
    io.to(`event:${eventId}`).emit('seats:sold', data);
  }
}

// tell viewers to refetch when event details or layout change
export function broadcastEventUpdated(eventId: string) {
  if (io) {
    io.to(`event:${eventId}`).emit('event:updated', { eventId });
  }
}

// tell viewers the event was deleted
export function broadcastEventDeleted(eventId: string) {
  if (io) {
    io.to(`event:${eventId}`).emit('event:deleted', { eventId });
  }
}
