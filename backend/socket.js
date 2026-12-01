/**
 * Socket.IO gateway.
 *
 * Security model:
 *   - The JWT is read from the handshake (`auth.token`) and verified before
 *     the connection is accepted; invalid/expired tokens are rejected.
 *   - The socket joins exactly one room, `user_<id>`, derived from the *token*.
 *     Clients cannot join, leave or subscribe to any room - any attempt is
 *     answered with an error message and ignored.
 *   - `emitToUser(userId, event, payload)` is the only way server code pushes
 *     data to a patient, so an alert can never reach another patient's browser.
 */

const { Server } = require('socket.io');
const { verifyAccessToken } = require('./utils/jwt');
const { getConfig } = require('./config/env');

const USER_ROOM_PREFIX = 'user_';

function userRoom(userId) {
  return `${USER_ROOM_PREFIX}${String(userId)}`;
}

function createSocketServer(httpServer, options = {}) {
  const { clientOrigins } = options.clientOrigins ? options : getConfig();

  const io = new Server(httpServer, {
    cors: {
      origin: options.clientOrigins || clientOrigins,
      credentials: true,
      methods: ['GET', 'POST'],
    },
    pingInterval: 25000,
    pingTimeout: 20000,
    // Reject connections that do not complete the handshake quickly.
    connectTimeout: 15000,
  });

  /** @type {Map<string, Set<string>>} userId -> socket ids currently connected */
  const presence = new Map();

  // ---- authentication ------------------------------------------------------
  io.use((socket, next) => {
    try {
      const token = socket.handshake.auth && socket.handshake.auth.token;
      const payload = verifyAccessToken(token);

      if (!payload || !payload.id) {
        return next(Object.assign(new Error('unauthorized'), { data: { code: 'INVALID_TOKEN' } }));
      }

      socket.data.userId = String(payload.id);
      socket.data.connectedAt = new Date().toISOString();
      return next();
    } catch (error) {
      return next(
        Object.assign(new Error('unauthorized'), {
          data: { code: 'INVALID_TOKEN', message: error.message },
        })
      );
    }
  });

  function track(userId, socketId) {
    if (!presence.has(userId)) presence.set(userId, new Set());
    presence.get(userId).add(socketId);
  }

  function untrack(userId, socketId) {
    const sockets = presence.get(userId);
    if (!sockets) return;
    sockets.delete(socketId);
    if (sockets.size === 0) presence.delete(userId);
  }

  io.on('connection', (socket) => {
    const userId = socket.data.userId;
    const room = userRoom(userId);

    socket.join(room);
    track(userId, socket.id);

    socket.emit('socket_connected', {
      room,
      connectedAt: socket.data.connectedAt,
      message: 'Live alert stream connected.',
    });

    // Any client-driven room manipulation is refused: rooms are assigned by the
    // server from the verified token only.
    ['join', 'join_room', 'leave', 'leave_room', 'subscribe', 'room'].forEach((eventName) => {
      socket.on(eventName, (payload) => {
        socket.emit('error_message', {
          code: 'ROOM_JOIN_NOT_ALLOWED',
          message: 'Rooms are assigned by the server; clients cannot join rooms.',
          requested: typeof payload === 'string' ? payload : undefined,
        });
      });
    });

    socket.on('ping_server', (payload, acknowledge) => {
      if (typeof acknowledge === 'function') {
        acknowledge({ ok: true, userId, serverTime: new Date().toISOString() });
      }
    });

    socket.on('disconnect', () => untrack(userId, socket.id));
    socket.on('error', () => untrack(userId, socket.id));
  });

  /** Push an event to every open socket of one patient. */
  function emitToUser(userId, event, payload) {
    const room = userRoom(userId);
    io.to(room).emit(event, payload);
    return { room, event, delivered: presence.has(String(userId)) };
  }

  function isUserOnline(userId) {
    return presence.has(String(userId));
  }

  function getStats() {
    return {
      connectedSockets: io.engine ? io.engine.clientsCount : 0,
      patientsOnline: presence.size,
    };
  }

  async function close() {
    await io.close();
  }

  return { io, emitToUser, isUserOnline, getStats, close, userRoom };
}

module.exports = { createSocketServer, userRoom, USER_ROOM_PREFIX };
