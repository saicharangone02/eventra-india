// import http from 'http';
// import { Server } from 'socket.io';
// import { createApp } from './app.js';
// import { connectDB } from './config/db.js';
// import { env } from './config/env.js';
// import { sweepExpiredEventPolls } from './controllers/interactionController.js';
// import { sweepExpiredEvents } from './controllers/eventController.js';

// async function bootstrap() {
//   await connectDB();

//   const app = createApp();
//   const server = http.createServer(app);

//   const allowedOrigins = env.nodeEnv === 'production'
//     ? [env.clientUrl]
//     : [env.clientUrl, 'http://localhost:5173', 'http://127.0.0.1:5173'];

//   const io = new Server(server, {
//     cors: {
//       origin: allowedOrigins,
//       methods: ['GET', 'POST']
//     }
//   });

//   const isObjectId = (id) => typeof id === 'string' && /^[a-f0-9]{24}$/i.test(id);

//   io.on('connection', (socket) => {
//     socket.on('join:event', (eventId) => {
//       if (isObjectId(eventId)) socket.join(`event:${eventId}`);
//     });
//     socket.on('leave:event', (eventId) => {
//       if (isObjectId(eventId)) socket.leave(`event:${eventId}`);
//     });
//     socket.on('join:vendorTask', (taskId) => {
//       if (isObjectId(taskId)) socket.join(`vendorTask:${taskId}`);
//     });
//     socket.on('leave:vendorTask', (taskId) => {
//       if (isObjectId(taskId)) socket.leave(`vendorTask:${taskId}`);
//     });
//   });

//   app.set('io', io);

//   // Close any expired events & live polls on boot
//   await sweepExpiredEvents(io).catch(() => {});
//   await sweepExpiredEventPolls(io).catch(() => {});

//   // Auto-close expired shows & live polls once event endDate passes
//   const pollSweepTimer = setInterval(() => {
//     sweepExpiredEvents(io).catch(() => {});
//     sweepExpiredEventPolls(io).catch(() => {});
//   }, 30000);
//   pollSweepTimer.unref();

//   server.listen(env.port, () => {
//     console.log(`[API] Eventra India Platform running on http://localhost:${env.port}`);
//   });
// }

// bootstrap().catch((err) => {
//   console.error('[BOOT ERROR]', err);
//   process.exit(1);
// });


import http from 'http';
import { Server } from 'socket.io';
import { createApp } from './app.js';
import { connectDB } from './config/db.js';
import { env } from './config/env.js';
import { sweepExpiredEventPolls } from './controllers/interactionController.js';
import { sweepExpiredEvents } from './controllers/eventController.js';
import { syncPlatformIsolationAndInPersonData } from './utils/startupSync.js';

const app = createApp();
let readyPromise = null;

const isObjectId = (id) => typeof id === 'string' && /^[a-f0-9]{24}$/i.test(id);

function attachSocketHandlers(io) {
  io.on('connection', (socket) => {
    socket.on('join:event', (eventId) => {
      if (isObjectId(eventId)) socket.join(`event:${eventId}`);
    });
    socket.on('leave:event', (eventId) => {
      if (isObjectId(eventId)) socket.leave(`event:${eventId}`);
    });
    socket.on('join:vendorTask', (taskId) => {
      if (isObjectId(taskId)) socket.join(`vendorTask:${taskId}`);
    });
    socket.on('leave:vendorTask', (taskId) => {
      if (isObjectId(taskId)) socket.leave(`vendorTask:${taskId}`);
    });
    socket.on('join:inquiry', (inquiryId) => {
      if (isObjectId(inquiryId)) socket.join(`inquiry:${inquiryId}`);
    });
    socket.on('leave:inquiry', (inquiryId) => {
      if (isObjectId(inquiryId)) socket.leave(`inquiry:${inquiryId}`);
    });
  });
}

async function ensureInitialized(io = null) {
  if (!readyPromise) {
    readyPromise = (async () => {
      await connectDB();
      await syncPlatformIsolationAndInPersonData().catch((err) => {
        console.warn('[STARTUP SYNC WARNING]', err?.message || err);
      });
      await sweepExpiredEvents(io).catch(() => {});
      await sweepExpiredEventPolls(io).catch(() => {});
    })().catch((err) => {
      readyPromise = null;
      throw err;
    });
  }
  return readyPromise;
}

if (!process.env.VERCEL) {
  const server = http.createServer(app);

  const allowedOrigins = env.nodeEnv === 'production'
    ? [env.clientUrl]
    : [env.clientUrl, 'http://localhost:5173', 'http://127.0.0.1:5173'];

  const io = new Server(server, {
    cors: {
      origin: allowedOrigins,
      methods: ['GET', 'POST']
    }
  });

  attachSocketHandlers(io);
  app.set('io', io);

  ensureInitialized(io)
    .then(() => {
      const pollSweepTimer = setInterval(() => {
        sweepExpiredEvents(io).catch(() => {});
        sweepExpiredEventPolls(io).catch(() => {});
      }, 30000);
      pollSweepTimer.unref();

      server.listen(env.port, () => {
        console.log(`[API] Eventra India Platform running on http://localhost:${env.port}`);
      });
    })
    .catch((err) => {
      console.error('[BOOT ERROR]', err);
      process.exit(1);
    });
}

export default async function handler(req, res) {
  try {
    await ensureInitialized(app.get('io') || null);
    return app(req, res);
  } catch (err) {
    console.error('[SERVERLESS ERROR]', err);
    const isHealthCheck = String(req.url || '').startsWith('/api/health');
    return res.status(isHealthCheck ? 200 : 500).json({
      success: false,
      service: 'Eventra India Event Management API',
      dbConnected: false,
      message: err?.message || 'Failed to initialize server'
    });
  }
}