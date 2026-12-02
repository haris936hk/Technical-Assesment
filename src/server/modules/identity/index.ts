import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { WORKSPACE_CONTEXT_HEADER, type Account, type Session } from '../../../contracts.js';
import type { Database } from '../../db/deadline.js';
import { ApiError, badRequest } from '../../errors.js';

const cookie = 'workspace_session';
const lifetime = 60 * 60 * 24 * 7;
const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const reloadRequired = () => new ApiError(409, 'workspace_reload_required', 'The workspace version changed. Reload this tab to continue.');

export async function seedDemo(pool: Pool): Promise<void> {
  await pool.query(`INSERT INTO accounts (id, name) VALUES
    ($1, $2), ($3, $4) ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
  ['00000000-0000-4000-8000-000000000001', 'Avery Chen', '00000000-0000-4000-8000-000000000002', 'Jordan Lee']);
}

export function identity(db: Database, demo: boolean, secure: boolean) {
  async function session(request: FastifyRequest): Promise<{ account: Account; contextId: string } | null> {
    if (!demo) return null;
    const token = request.cookies[cookie];
    if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
    const result = await db.query<Account & { context_id: string }>(`SELECT a.id, a.name, s.context_id FROM sessions s JOIN accounts a ON a.id = s.account_id
      WHERE s.token_hash = $1 AND s.expires_at > now()`, [hash(token)]);
    const row = result.rows[0];
    return row ? { account: { id: row.id, name: row.name }, contextId: row.context_id } : null;
  }
  async function requireActor(request: FastifyRequest): Promise<Account> {
    const active = await session(request);
    if (!active) throw new ApiError(401, 'unauthorized', 'An active session is required.');
    const context = request.headers[WORKSPACE_CONTEXT_HEADER];
    if (context === undefined) throw reloadRequired();
    if (context !== active.contextId) throw new ApiError(409, 'session_changed', 'The active session has changed.');
    return active.account;
  }
  async function accounts(): Promise<Account[]> {
    if (!demo) return [];
    return (await db.query<Account>('SELECT id, name FROM accounts ORDER BY name, id')).rows;
  }
  async function register(app: FastifyInstance): Promise<void> {
    app.get('/api/session', async (request): Promise<Session> => {
      const active = await session(request);
      return { account: active?.account ?? null, contextId: active?.contextId ?? null, demoAccounts: await accounts() };
    });
    app.post('/api/session', async (request, reply): Promise<Session> => {
      if (!demo) throw new ApiError(403, 'forbidden', 'Demo account selection is disabled.');
      const body = request.body as { accountId?: unknown } | null;
      if (!body || typeof body.accountId !== 'string' || !uuid.test(body.accountId)) badRequest('Choose a valid account.');
      const token = randomBytes(32).toString('hex');
      const contextId = randomUUID();
      const demoAccounts = await accounts();
      const account = demoAccounts.find(candidate => candidate.id === body.accountId);
      if (!account) badRequest('Choose a valid account.');
      const previous = request.cookies[cookie];
      const tokenHash = previous && /^[a-f0-9]{64}$/.test(previous) ? hash(previous) : null;
      const context = request.headers[WORKSPACE_CONTEXT_HEADER];
      await db.transaction(async client => {
        if (context !== undefined) {
          // DELETE is the compare-and-swap: competing switches can consume this session only once.
          if (!tokenHash || typeof context !== 'string' || !(await client.query(
            'DELETE FROM sessions WHERE token_hash = $1 AND context_id::text = $2 AND expires_at > now()',
            [tokenHash, context],
          )).rowCount) throw new ApiError(409, 'session_changed', 'The active session has changed.');
        } else if (tokenHash && (await client.query(
          'SELECT 1 FROM sessions WHERE token_hash = $1 AND expires_at > now()', [tokenHash],
        )).rowCount) {
          throw reloadRequired();
        }
        await client.query("INSERT INTO sessions (token_hash, account_id, context_id, expires_at) VALUES ($1, $2, $3, now() + interval '7 days')", [hash(token), account.id, contextId]);
      });
      reply.setCookie(cookie, token, { path: '/', httpOnly: true, sameSite: 'lax', secure, maxAge: lifetime });
      return { account, contextId, demoAccounts };
    });
  }
  return { requireActor, register };
}
