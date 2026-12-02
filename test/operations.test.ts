import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { connect, createServer, type AddressInfo, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { it } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { Pool } from 'pg';
import { IDEMPOTENCY_HEADER, WORKSPACE_CONTEXT_HEADER, type Session } from '../src/contracts.js';
import { createApp } from '../src/server/app.js';
import { migrate } from '../src/server/db/migrate.js';
import { createRequestPool } from '../src/server/db/pool.js';
import { seedDemo } from '../src/server/modules/identity/index.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) throw new Error('Set TEST_DATABASE_URL to run PostgreSQL integration tests.');

async function isolatedDatabase() {
  const admin = new Pool({ connectionString: databaseUrl });
  const schema = 'operations_' + randomUUID().replaceAll('-', '');
  try { await admin.query(`CREATE SCHEMA ${schema}`); }
  catch (error) { await admin.end(); throw error; }
  const url = new URL(databaseUrl!);
  url.searchParams.set('options', '-c search_path=' + schema);
  return {
    admin, url,
    async close() {
      try { await admin.query(`DROP SCHEMA ${schema} CASCADE`); }
      finally { await admin.end(); }
    },
  };
}

// Pass real PostgreSQL traffic until the test either refuses new sockets or
// blackholes packets on a connection the application has already established.
function databaseLink(url: URL) {
  const sockets = new Set<Socket>();
  let stalled = false;
  const listener = createServer(client => {
    const upstream = connect(Number(url.port || 5432), url.hostname);
    sockets.add(client);
    client.on('data', data => { if (!stalled) upstream.write(data); });
    upstream.on('data', data => { if (!stalled) client.write(data); });
    client.on('error', () => client.destroy());
    upstream.on('error', () => upstream.destroy());
    client.once('close', () => { sockets.delete(client); upstream.destroy(); });
    upstream.once('close', () => client.destroy());
  });
  return {
    set stalled(value: boolean) { stalled = value; },
    async start(port = 0) {
      const started = once(listener, 'listening');
      listener.listen(port, '127.0.0.1');
      await started;
      return (listener.address() as AddressInfo).port;
    },
    async stop() {
      if (!listener.listening) return;
      const stopped = once(listener, 'close');
      listener.close();
      for (const socket of sockets) socket.destroy();
      await stopped;
    },
  };
}

it('bounds requests and readiness through outages and pool saturation, then recovers in place', { timeout: 22_000 }, async () => {
  const fixture = await isolatedDatabase();
  const setup = new Pool({ connectionString: fixture.url.href });
  const link = databaseLink(fixture.url);
  const port = await link.start();
  const endpoint = new URL(fixture.url);
  endpoint.hostname = '127.0.0.1';
  endpoint.port = String(port);
  const pool = createRequestPool(endpoint.href);
  // Production logs idle connection failures. In this fixture they are intentional.
  pool.on('error', () => undefined);
  const origin = 'http://localhost:3000';
  const app = await createApp({ pool, origin, demo: true });
  try {
    await migrate(setup);
    await seedDemo(setup);
    const session = (await app.inject('/api/session')).json<Session>();
    const switched = await app.inject({ method: 'POST', url: '/api/session', headers: { origin }, payload: { accountId: session.demoAccounts[0]!.id } });
    assert.equal(switched.statusCode, 200, switched.body);
    const cookie = (switched.headers['set-cookie'] as string).split(';')[0]!;
    const context = switched.json<Session>().contextId;
    assert.ok(context);
    const headers = { cookie, [WORKSPACE_CONTEXT_HEADER]: context };

    async function assertUnavailable(url: string, maximum: number) {
      const started = performance.now();
      const response = await app.inject({ url, headers });
      const elapsed = performance.now() - started;
      assert.equal(response.statusCode, 503, response.body);
      assert.ok(elapsed < maximum, `${url} took ${Math.round(elapsed)} ms (budget: ${maximum} ms)`);
      assert.equal(response.headers['cache-control'], 'no-store');
      if (url === '/ready') assert.deepEqual(response.json(), { ready: false });
      else {
        assert.equal(response.json().error.code, 'database_unavailable');
        assert.ok(response.headers['retry-after']);
      }
    }

    assert.equal((await app.inject('/ready')).statusCode, 200);
    await link.stop();
    await assertUnavailable('/ready', 2_000);
    await assertUnavailable('/api/documents', 5_000);
    await link.start(port);
    assert.equal((await app.inject('/ready')).statusCode, 200);

    link.stalled = true;
    await assertUnavailable('/ready', 2_000);
    link.stalled = false;
    assert.equal((await app.inject('/ready')).statusCode, 200);
    link.stalled = true;
    await assertUnavailable('/api/documents', 5_000);
    link.stalled = false;
    assert.equal((await app.inject('/ready')).statusCode, 200);
    assert.equal((await app.inject({ url: '/api/documents', headers })).statusCode, 200);
    assert.equal((await app.inject('/api/documents')).statusCode, 401);

    link.stalled = true;
    const limit = pool.options.max!;
    const stalled = Array.from({ length: limit + 2 }, () => assertUnavailable('/api/documents', 5_000));
    const probe = assertUnavailable('/ready', 2_000);
    try {
      const queueDeadline = performance.now() + 1_000;
      while (pool.waitingCount === 0 && performance.now() < queueDeadline) await delay(5);
      assert.equal(pool.totalCount, limit);
      assert.ok(pool.waitingCount > 0, 'the test must exercise requests queued behind a full pool');
    } finally {
      await Promise.all([probe, ...stalled]);
      link.stalled = false;
    }
    assert.equal(pool.waitingCount, 0);
    assert.equal(pool.totalCount, 0);
    assert.equal((await app.inject('/ready')).statusCode, 200);
    const created = await app.inject({
      method: 'POST', url: '/api/documents', headers: { ...headers, origin, [IDEMPOTENCY_HEADER]: randomUUID() },
    });
    assert.equal(created.statusCode, 201, created.body);
  } finally {
    await app.close();
    await pool.end();
    await link.stop();
    await setup.end();
    await fixture.close();
  }
});

it('keeps a baseline session valid after migration and instructs the old tab to reload', async () => {
  const fixture = await isolatedDatabase();
  const pool = createRequestPool(fixture.url.href);
  const baseline = await mkdtemp(join(tmpdir(), 'workspace-baseline-'));
  const origin = 'http://localhost:3000';
  const app = await createApp({ pool, origin, demo: true });
  try {
    for (const name of ['001_identity.sql', '002_documents.sql']) {
      await copyFile(join('migrations', name), join(baseline, name));
    }
    await migrate(pool, baseline);
    await seedDemo(pool);
    const token = randomBytes(32).toString('hex');
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const { rows: [account] } = await pool.query<{ id: string }>('SELECT id FROM accounts ORDER BY id LIMIT 1');
    assert.ok(account);
    await pool.query(
      "INSERT INTO sessions (token_hash, account_id, expires_at) VALUES ($1, $2, now() + interval '1 hour')",
      [tokenHash, account.id],
    );
    await migrate(pool);
    const cookie = 'workspace_session=' + token;
    const stale = await app.inject({ url: '/api/documents', headers: { cookie } });
    assert.equal(stale.statusCode, 409);
    assert.equal(stale.json().error.code, 'workspace_reload_required');

    const refreshed = (await app.inject({ url: '/api/session', headers: { cookie } })).json<Session>();
    assert.equal(refreshed.account?.id, account.id);
    assert.ok(refreshed.contextId);
    const documents = await app.inject({ url: '/api/documents', headers: { cookie, [WORKSPACE_CONTEXT_HEADER]: refreshed.contextId } });
    assert.equal(documents.statusCode, 200, documents.body);
  } finally {
    await app.close();
    await pool.end();
    await rm(baseline, { recursive: true, force: true });
    await fixture.close();
  }
});

it('rolls back an interrupted migration and serializes concurrent retries', { timeout: 12_000 }, async () => {
  const fixture = await isolatedDatabase();
  const applicationName = 'migration-fixture-' + randomUUID();
  const runner = new Pool({ connectionString: fixture.url.href, application_name: applicationName });
  const scratch = await mkdtemp(join(tmpdir(), 'workspace-migration-'));
  const barrier = 450379641;
  const controller = await fixture.admin.connect();
  let locked = false;
  try {
    await migrate(runner);
    const readHistory = async () => (await runner.query('SELECT version, checksum FROM schema_migrations ORDER BY version')).rows;
    const original = await readHistory();
    await writeFile(join(scratch, '990_probe.sql'), 'CREATE TABLE hardening_migration_probe (id integer PRIMARY KEY);');
    await writeFile(join(scratch, '991_barrier.sql'), `SELECT pg_advisory_xact_lock(${barrier});`);
    await controller.query('SELECT pg_advisory_lock($1)', [barrier]);
    locked = true;

    async function waitForLock(pattern: string) {
      const end = performance.now() + 2_000;
      do {
        const { rows } = await controller.query<{ pid: number }>(`SELECT pid FROM pg_stat_activity
          WHERE application_name = $1 AND wait_event_type = 'Lock' AND query LIKE $2`, [applicationName, pattern]);
        if (rows[0]) return rows[0].pid;
        await delay(15);
      } while (performance.now() < end);
      assert.fail(`No migration runner reached lock ${pattern}.`);
    }

    const interrupted = migrate(runner, scratch);
    const rejected = assert.rejects(interrupted, /terminat|closed/i);
    const pid = await waitForLock(`%pg_advisory_xact_lock(${barrier})%`);
    assert.equal((await controller.query('SELECT pg_terminate_backend($1) AS terminated', [pid])).rows[0].terminated, true);
    await rejected;
    assert.deepEqual(await readHistory(), original);
    assert.equal((await runner.query("SELECT to_regclass('hardening_migration_probe') AS name")).rows[0].name, null);

    const retries = Promise.all([migrate(runner, scratch), migrate(runner, scratch)]);
    void retries.catch(() => undefined);
    await waitForLock(`%pg_advisory_xact_lock(${barrier})%`);
    await waitForLock('%pg_advisory_xact_lock(1676652703)%');
    await controller.query('SELECT pg_advisory_unlock($1)', [barrier]);
    locked = false;
    const results = await retries;
    assert.deepEqual(results.sort((a, b) => b.length - a.length), [['990_probe.sql', '991_barrier.sql'], []]);
    const applied = await readHistory();
    assert.deepEqual(applied.slice(0, original.length), original);
    assert.deepEqual(applied.slice(original.length).map(row => row.version), ['990_probe.sql', '991_barrier.sql']);
    assert.equal((await runner.query("SELECT to_regclass('hardening_migration_probe') AS name")).rows[0].name, 'hardening_migration_probe');
  } finally {
    if (locked) await controller.query('SELECT pg_advisory_unlock($1)', [barrier]);
    controller.release();
    await runner.end();
    await fixture.close();
    await rm(scratch, { recursive: true });
  }
});
