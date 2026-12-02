const { createProxyMiddleware } = require('http-proxy-middleware');

const target = process.env.API_PROXY_TARGET || 'http://127.0.0.1:7070';

module.exports = function configureDevelopmentProxy(app) {
  app.use(
    '/api',
    createProxyMiddleware({
      target,
      changeOrigin: true,
      logLevel: 'warn',
      onProxyReq(proxyReq) {
        // API and Socket.IO requests are same-origin from the browser; remove
        // the preview-host Origin at the trusted dev proxy so Express's browser
        // CORS allow-list need not be weakened for local development.
        proxyReq.removeHeader('origin');
      },
    })
  );

  app.use(
    '/socket.io',
    createProxyMiddleware('/socket.io', {
      target,
      changeOrigin: true,
      ws: true,
      logLevel: 'warn',
      onProxyReq(proxyReq) {
        proxyReq.removeHeader('origin');
      },
      onProxyReqWs(proxyReq) {
        proxyReq.removeHeader('origin');
      },
    })
  );
};
