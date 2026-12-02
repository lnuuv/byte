import { createApp } from './app.js';
import { config } from './config.js';
import { logger } from './logger.js';
import { providerStatus, verifyChatModel } from './ai/registry.js';
import { detectionStatus } from './modules/detection/service.js';

const app = createApp();
const server = app.listen(config.PORT, () => {
  logger.info({ port: config.PORT, env: config.NODE_ENV, ai: providerStatus(), detection: detectionStatus(), accessRestricted: config.allowlist !== null }, 'BTEC AI server listening');
  void verifyChatModel(logger);
  if (!config.allowlist && config.NODE_ENV === 'production') {
    logger.warn('ACCESS_ALLOWLIST is not set: anyone who signs up can use this deployment and its AI credits.');
  }
});
server.requestTimeout = 0; // SSE streams and large uploads manage their own timeouts
server.headersTimeout = 65_000;
server.keepAliveTimeout = 61_000;

function shutdown(signal: string) {
  logger.info({ signal }, 'shutting down');
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (err) => logger.error({ err }, 'unhandled rejection'));
