/**
 * Socket.IO gateway tests - real server, real clients, no database needed.
 *
 * Verifies the security contract: connections require a valid JWT, each socket
 * is placed in exactly one `user_<id>` room chosen by the server, events reach
 * only the intended patient, and clients cannot join arbitrary rooms.
 */

const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const jwt = require('jsonwebtoken');
const { io } = require('socket.io-client');

const { createSocketServer, userRoom } = require('../../socket');
const { signToken } = require('../../utils/jwt');

const USER_A = '64b000000000000000000001';
const USER_B = '64b000000000000000000002';

async function startGateway() {
  const httpServer = http.createServer();
  const gateway = createSocketServer(httpServer, { clientOrigins: ['http://localhost:4321'] });
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));

  return {
    httpServer,
    gateway,
    url: `http://127.0.0.1:${httpServer.address().port}`,
    async close() {
      await gateway.close();
      await new Promise((resolve) => httpServer.close(() => resolve()));
    },
  };
}

/**
 * Connect a client and capture the `socket_connected` welcome event.
 * The listener is registered *before* the connection completes so the event
 * can never be missed.
 */
function connectClient(url, auth) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('socket connection timed out')), 10000);

    const client = io(url, { auth, transports: ['websocket'], reconnection: false, forceNew: true });
    const welcome = new Promise((resolveWelcome) => {
      client.once('socket_connected', resolveWelcome);
    });

    client.on('connect', () => {
      clearTimeout(timer);
      resolve({ client, welcome });
    });
    client.on('connect_error', (error) => {
      clearTimeout(timer);
      client.close();
      reject(error);
    });
  });
}

function waitForEvent(client, eventName, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out waiting for "${eventName}"`)), timeoutMs);
    client.once(eventName, (payload) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

function expectNoEvent(client, eventName, windowMs = 700) {
  return new Promise((resolve) => {
    let received = false;
    const handler = () => {
      received = true;
    };
    client.on(eventName, handler);
    setTimeout(() => {
      client.off(eventName, handler);
      resolve(received);
    }, windowMs);
  });
}

test('the room name is derived from the user id', () => {
  assert.equal(userRoom(USER_A), `user_${USER_A}`);
  assert.notEqual(userRoom(USER_A), userRoom(USER_B));
});

test('connections without a token are rejected', async (t) => {
  const gateway = await startGateway();
  t.after(() => gateway.close());

  await assert.rejects(() => connectClient(gateway.url, {}), (error) => /unauthorized/.test(error.message));
  assert.equal(gateway.gateway.isUserOnline(USER_A), false);
});

test('connections with an invalid token are rejected', async (t) => {
  const gateway = await startGateway();
  t.after(() => gateway.close());

  await assert.rejects(() => connectClient(gateway.url, { token: 'not-a-jwt' }), /unauthorized/);

  const foreignToken = jwt.sign({ id: USER_A }, 'wrong-secret-wrong-secret-wrong', { expiresIn: '1h' });
  await assert.rejects(() => connectClient(gateway.url, { token: foreignToken }), /unauthorized/);
});

test('expired tokens are rejected', async (t) => {
  const gateway = await startGateway();
  t.after(() => gateway.close());

  const config = require('../../config/env').loadConfig({ force: true });
  const expired = jwt.sign({ id: USER_A }, config.jwtSecret, {
    expiresIn: '-1s',
    issuer: 'vitalsense-api',
    audience: 'vitalsense-client',
  });

  await assert.rejects(() => connectClient(gateway.url, { token: expired }), /unauthorized/);
});

test('a valid token is accepted and the socket joins its own room', async (t) => {
  const gateway = await startGateway();
  t.after(() => gateway.close());

  const { client, welcome } = await connectClient(gateway.url, { token: signToken({ id: USER_A }) });
  const payload = await welcome;

  assert.equal(payload.room, `user_${USER_A}`);
  assert.match(payload.message, /connected/i);
  assert.equal(gateway.gateway.isUserOnline(USER_A), true);
  assert.equal(gateway.gateway.isUserOnline(USER_B), false);

  client.close();
  await new Promise((resolve) => setTimeout(resolve, 250));
  assert.equal(gateway.gateway.isUserOnline(USER_A), false, 'presence should clear on disconnect');
});

test('events are delivered only to the intended patient', async (t) => {
  const gateway = await startGateway();
  t.after(() => gateway.close());

  const connectionA = await connectClient(gateway.url, { token: signToken({ id: USER_A }) });
  const connectionB = await connectClient(gateway.url, { token: signToken({ id: USER_B }) });
  await connectionA.welcome;
  await connectionB.welcome;

  const payload = { type: 'abnormal_vital', severity: 'warning', message: 'Glucose above range' };
  const delivery = gateway.gateway.emitToUser(USER_A, 'health_alert', payload);

  assert.equal(delivery.room, `user_${USER_A}`);
  assert.deepEqual(await waitForEvent(connectionA.client, 'health_alert'), payload);

  const leaked = await expectNoEvent(connectionB.client, 'health_alert');
  assert.equal(leaked, false, 'patient B must not receive patient A alerts');

  connectionA.client.close();
  connectionB.client.close();
});

test('an offline patient receives nothing and no error is raised', async (t) => {
  const gateway = await startGateway();
  t.after(() => gateway.close());

  const delivery = gateway.gateway.emitToUser(USER_A, 'health_alert', { message: 'nobody is listening' });
  assert.equal(delivery.delivered, false);
  assert.equal(gateway.gateway.isUserOnline(USER_A), false);
});

test('clients cannot join another patient room', async (t) => {
  const gateway = await startGateway();
  t.after(() => gateway.close());

  const { client } = await connectClient(gateway.url, { token: signToken({ id: USER_A }) });

  client.emit('join', { room: userRoom(USER_B) });
  client.emit('join_room', userRoom(USER_B));
  client.emit('subscribe', { room: userRoom(USER_B) });

  const error = await waitForEvent(client, 'error_message');
  assert.equal(error.code, 'ROOM_JOIN_NOT_ALLOWED');
  assert.match(error.message, /cannot join rooms/i);

  // Even after those attempts, patient A never receives patient B's events.
  const connectionB = await connectClient(gateway.url, { token: signToken({ id: USER_B }) });
  await connectionB.welcome;
  gateway.gateway.emitToUser(USER_B, 'health_alert', { message: 'only for B' });

  const leakedToA = await expectNoEvent(client, 'health_alert');
  assert.equal(leakedToA, false);

  client.close();
  connectionB.client.close();
});

test('the server answers a lightweight ping with the authenticated identity', async (t) => {
  const gateway = await startGateway();
  t.after(() => gateway.close());

  const { client } = await connectClient(gateway.url, { token: signToken({ id: USER_A }) });

  const reply = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('acknowledgement timed out')), 4000);
    client.emit('ping_server', {}, (response) => {
      clearTimeout(timer);
      resolve(response);
    });
  });

  assert.equal(reply.ok, true);
  assert.equal(reply.userId, USER_A);

  client.close();
});

test('gateway statistics track connected patients and sockets', async (t) => {
  const gateway = await startGateway();
  t.after(() => gateway.close());

  const first = await connectClient(gateway.url, { token: signToken({ id: USER_A }) });
  const second = await connectClient(gateway.url, { token: signToken({ id: USER_A }) });

  const stats = gateway.gateway.getStats();
  assert.equal(stats.patientsOnline, 1, 'two sockets of the same patient count once');
  assert.ok(stats.connectedSockets >= 2);

  first.client.close();
  second.client.close();
});
