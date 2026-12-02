import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { createRequestPool } from './db/pool.js';

const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error('PORT must be a TCP port.');
const origin = URL.parse(process.env.APP_ORIGIN ?? `http://localhost:${process.env.NODE_ENV === 'production' ? port : 5173}`);
if (!origin || !['http:', 'https:'].includes(origin.protocol) || origin.href !== origin.origin + '/') {
  throw new Error('APP_ORIGIN must be an HTTP(S) origin without a path.');
}
const pool = createRequestPool();
const clientDir = process.env.NODE_ENV === 'production'
  ? fileURLToPath(new URL('../../client/', import.meta.url))
  : undefined;

try {
  const app = await createApp({ pool, origin: origin.origin, demo: process.env.DEMO_ACCOUNTS === 'true', clientDir, logger: true });
  pool.on('error', (error) => app.log.error(error, 'Idle database connection failed'));
  await app.listen({ port, host: process.env.HOST ?? '127.0.0.1' });
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      void app.close().then(() => pool.end()).catch((error: unknown) => {
        app.log.error(error);
        process.exitCode = 1;
      });
    });
  }
} catch (error) {
  await pool.end();
  throw error;
}
