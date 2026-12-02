/**
 * MongoDB connection management (Mongoose).
 *
 * The API deliberately starts listening even when MongoDB is unreachable so
 * that `/api/health` can report the degraded state. Every route that touches
 * the database is guarded by `requireDatabase`, which answers 503 with a clear
 * message instead of letting Mongoose buffer queries until they time out.
 */

const mongoose = require('mongoose');

const STATE_NAMES = {
  0: 'disconnected',
  1: 'connected',
  2: 'connecting',
  3: 'disconnecting',
};

/** Connect to MongoDB using the validated MONGO_URI. */
async function connectDatabase(uri, options = {}) {
  mongoose.set('strictQuery', true);

  await mongoose.connect(uri, {
    serverSelectionTimeoutMS: options.serverSelectionTimeoutMS || 8000,
    maxPoolSize: options.maxPoolSize || 10,
    ...options,
  });

  return mongoose.connection;
}

/** Register connection lifecycle logging (safe to call once at startup). */
function attachConnectionLogging(logger = console) {
  const { connection } = mongoose;

  if (attachConnectionLogging._attached) return;
  attachConnectionLogging._attached = true;

  connection.on('connected', () => {
    logger.info?.(`[db] MongoDB connected (${connection.host || 'n/a'}/${connection.name})`)
    || logger.log(`[db] MongoDB connected (${connection.host || 'n/a'}/${connection.name})`);
  });
  connection.on('error', (error) => {
    (logger.error || logger.log).call(logger, `[db] MongoDB connection error: ${error.message}`);
  });
  connection.on('disconnected', () => {
    (logger.warn || logger.log).call(logger, '[db] MongoDB disconnected');
  });
}

/** True only when the connection is usable right now. */
function isDatabaseConnected() {
  return mongoose.connection.readyState === 1;
}

/** JSON-serialisable connection summary used by /api/health. */
function getDatabaseStatus() {
  const { connection } = mongoose;
  return {
    connected: isDatabaseConnected(),
    state: STATE_NAMES[connection.readyState] || 'unknown',
    host: connection.host || null,
    name: connection.name || null,
  };
}

/** Close the connection (used by graceful shutdown and scripts). */
async function disconnectDatabase() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}

module.exports = {
  mongoose,
  connectDatabase,
  attachConnectionLogging,
  isDatabaseConnected,
  getDatabaseStatus,
  disconnectDatabase,
};
