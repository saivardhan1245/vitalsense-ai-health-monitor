/**
 * Service health endpoint (GET /api/health).
 *
 * Reports the state of the API, its MongoDB connection and the ML service so
 * operators can see at a glance which component is down. It never throws.
 */

const os = require('os');
const { getDatabaseStatus } = require('../config/db');
const { checkHealth } = require('../services/mlService');
const { getConfig } = require('../config/env');
const asyncHandler = require('../utils/asyncHandler');
const { safeEndpointLabel } = require('../utils/safeEndpointLabel');

const STARTED_AT = Date.now();
const PACKAGE_VERSION = require('../package.json').version;

const getHealth = asyncHandler(async function getHealth(_req, res) {
  const config = getConfig();
  const database = getDatabaseStatus();
  const mlService = await checkHealth();

  const healthy = database.connected && mlService.reachable && mlService.readyForPredictions;

  res.json({
    status: healthy ? 'ok' : 'degraded',
    service: 'vitalsense-api',
    version: PACKAGE_VERSION,
    environment: config.nodeEnv,
    uptimeSeconds: Math.round((Date.now() - STARTED_AT) / 1000),
    timestamp: new Date().toISOString(),
    database,
    mlService: {
      url: safeEndpointLabel(config.mlServiceUrl),
      reachable: mlService.reachable,
      status: mlService.status,
      readyForPredictions: mlService.readyForPredictions,
      models: mlService.models || {},
      error: mlService.error || null,
    },
    system: {
      nodeVersion: process.version,
      platform: `${os.platform()} ${os.release()}`,
      cpus: os.cpus().length,
      memoryUsedMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
    },
  });
});

module.exports = { getHealth };
