import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import type { Pool } from 'pg';
import { API_DB_BUDGET_MS, READY_DB_BUDGET_MS, requestDatabase, withDatabaseDeadline } from './db/deadline.js';
import { ApiError } from './errors.js';
import { identity } from './modules/identity/index.js';
import { documents } from './modules/documents/index.js';
import { imports } from './modules/import/index.js';

export async function createApp(options: { pool: Pool; origin: string; demo: boolean; clientDir?: string; logger?: boolean }): Promise<FastifyInstance> {
  const app = Fastify({ logger: options.logger ?? false, bodyLimit: 4 * 1024 * 1024 });
  await app.register(cookie);
  await app.register(multipart);
  const db = requestDatabase(options.pool);
  app.addHook('onRoute', route => {
    if (!route.url.startsWith('/api/')) return;
    const handler = route.handler;
    route.handler = function (request, reply) {
      return withDatabaseDeadline(API_DB_BUDGET_MS, () => handler.call(this, request, reply));
    };
  });
  app.addHook('onRequest', async (request, reply) => {
    if (request.routeOptions.url?.startsWith('/api/') || request.url.startsWith('/api/')) {
      reply.header('Cache-Control', 'no-store');
      if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method) && request.headers.origin !== options.origin) {
        throw new ApiError(403, 'forbidden', 'A same-origin request is required.');
      }
    }
  });
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof ApiError) {
      if (error.status === 503) reply.header('Retry-After', '1');
      return reply.code(error.status).send({ error: { code: error.code, message: error.message } });
    }
    const candidate = (error as { statusCode?: number } | null)?.statusCode;
    const status = candidate && candidate >= 400 && candidate < 500 ? candidate : 500;
    if (status === 500) app.log.error(error);
    return reply.code(status).send({ error: { code: status === 413 ? 'too_large' : status === 500 ? 'internal_error' : 'invalid_request', message: status === 413 ? 'Request exceeds the supported size.' : status === 500 ? 'An internal error occurred.' : 'Invalid request.' } });
  });
  app.get('/ready', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
    try {
      await withDatabaseDeadline(READY_DB_BUDGET_MS, () => db.query('SELECT 1'));
      return { ready: true };
    } catch {
      return reply.code(503).send({ ready: false });
    }
  });
  const auth = identity(db, options.demo, new URL(options.origin).protocol === 'https:');
  const docs = documents(db, auth.requireActor);
  await auth.register(app);
  await docs.register(app);
  await imports(auth.requireActor, docs.create).register(app);
  if (options.clientDir) await app.register(fastifyStatic, { root: options.clientDir });
  app.setNotFoundHandler((_request, reply) => reply.code(404).send({ error: { code: 'not_found', message: 'Not found.' } }));
  return app;
}
