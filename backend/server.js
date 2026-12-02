/**
 * VitalSense Pro - Express API entry point (port 7070).
 *
 * Startup order:
 *   1. validate the environment (fails fast with a readable message)
 *   2. build the Express app (helmet, CORS allow-list, JSON body limits,
 *      rate limiting, routes, 404 + centralized error handler)
 *   3. attach Socket.IO to the same HTTP server
 *   4. start listening (the API boots even if MongoDB is still starting -
 *      database routes answer 503 until the connection is live)
 *   5. start the idempotent reminder cron worker
 *   6. connect to MongoDB with retries
 *
 * Run with:  npm run dev   (nodemon)   or   npm start
 */

const http = require('http');
const express = require('express');

const { loadConfig } = require('./config/env');
const { connectDatabase, attachConnectionLogging, disconnectDatabase, getDatabaseStatus } = require('./config/db');
const apiRoutes = require('./routes');
const { helmetMiddleware, corsMiddleware } = require('./middleware/security');
const { apiLimiter } = require('./middleware/rateLimiter');
const { notFound, errorHandler } = require('./middleware/errorHandler');
const { createSocketServer } = require('./socket');
const { createReminderScheduler } = require('./services/reminderScheduler');
const { safeEndpointLabel } = require('./utils/safeEndpointLabel');

const PACKAGE_VERSION = require('./package.json').version;

function readEnvInt(name, fallback) {
  const parsed = Number.parseInt(process.env[name] || '', 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** Build the Express application (exported so tests can inspect the stack). */
function createApp() {
  const config = loadConfig();
  const app = express();

  app.disable('x-powered-by');
  if (config.trustProxy > 0) app.set('trust proxy', config.trustProxy);

  app.use(helmetMiddleware);
  app.use(corsMiddleware);

  // Request body parsing with a hard size limit.
  app.use(express.json({ limit: '1mb', strict: true }));
  app.use(express.urlencoded({ extended: false, limit: '1mb' }));

  // A tiny marker for infrastructure probes.
  app.get('/ping', (_req, res) => {
    res.json({ ok: true, service: 'vitalsense-api', timestamp: new Date().toISOString() });
  });

  app.use('/api', apiLimiter, apiRoutes);

  app.use(notFound);
  app.use(errorHandler);

  return app;
}

/**
 * Connect to MongoDB, retrying a few times so the API still comes up when the
 * database service starts a moment later (common on Windows).
 */
async function connectWithRetry(uri, { maxAttempts, delayMs } = {}) {
  const attempts = maxAttempts ?? readEnvInt('DB_CONNECT_ATTEMPTS', 10);
  const delay = delayMs ?? readEnvInt('DB_CONNECT_DELAY_MS', 3000);

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      await connectDatabase(uri, { serverSelectionTimeoutMS: Math.min(delay, 5000) });
      return { connected: true, attempts: attempt };
    } catch (error) {
      if (attempt === attempts) {
        console.error(
          `[db] Could not connect to MongoDB after ${attempts} attempt(s): ${error.message}\n` +
            '     Database routes will answer 503 until MongoDB is reachable.'
        );
        return { connected: false, attempts: attempt, error: error.message };
      }
      console.warn(
        `[db] MongoDB not reachable (attempt ${attempt}/${attempts}): ${error.message} - retrying in ${Math.round(delay / 1000)}s`
      );
      await sleep(delay);
    }
  }
  return { connected: false, attempts };
}

/** Start HTTP + Socket.IO, the reminder cron worker, and MongoDB retries. */
async function startServer(options = {}) {
  const config = loadConfig();
  attachConnectionLogging();

  const app = options.app || createApp();
  const httpServer = http.createServer(app);
  const socket = createSocketServer(httpServer);
  const emitHealthAlert = (userId, alert) => socket.emitToUser(userId, 'health_alert', alert);
  app.locals.emitHealthAlert = emitHealthAlert;
  const reminderScheduler = createReminderScheduler({ emitHealthAlert });

  await new Promise((resolve, reject) => {
    const onError = (error) => {
      httpServer.off('error', onError);
      reject(error);
    };
    httpServer.once('error', onError);
    httpServer.listen(config.port, config.host, () => {
      httpServer.off('error', onError);
      resolve();
    });
  });

  if (options.reminderSchedulerEnabled !== false) reminderScheduler.start();

  console.log(
    `[server] VitalSense API v${PACKAGE_VERSION} listening on http://${config.host}:${config.port} (${config.nodeEnv})`
  );
  console.log(`[server] CORS allowed origins: ${config.clientOrigins.join(', ')}`);
  console.log(`[server] ML service: ${safeEndpointLabel(config.mlServiceUrl)}`);

  // Non-blocking: the API is usable (and /api/health informative) even while
  // MongoDB is still starting up.
  const databasePromise = connectWithRetry(config.mongoUri, options.database).then((result) => {
    if (result.connected) {
      console.log('[server] MongoDB connection established.');
    }
    return result;
  });

  const shutdown = async (signal) => {
    console.log(`\n[server] ${signal} received - shutting down...`);
    try {
      reminderScheduler.stop();
      await socket.close();
      await new Promise((resolve) => httpServer.close(() => resolve()));
      await disconnectDatabase();
    } catch (error) {
      console.error('[server] Error during shutdown:', error.message);
    }
    process.exit(0);
  };

  process.on('SIGINT', () => { void shutdown('SIGINT'); });
  process.on('SIGTERM', () => { void shutdown('SIGTERM'); });

  return { app, httpServer, socket, reminderScheduler, config, databasePromise, getDatabaseStatus };
}

if (require.main === module) {
  startServer()
    .then(() => {
      // Keep the event loop alive; the HTTP server holds it open.
    })
    .catch((error) => {
      console.error('[server] Failed to start:', error.message);
      process.exit(1);
    });
}

module.exports = { createApp, startServer, connectWithRetry };
