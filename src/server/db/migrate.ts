import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Pool } from 'pg';

export async function migrate(pool: Pool, directory = 'migrations'): Promise<string[]> {
  const versions = (await readdir(directory)).filter((name) => /^\d{3}_[a-z_]+\.sql$/.test(name)).sort();
  const client = await pool.connect();
  let broken = false;
  const disconnected = () => { broken = true; };
  client.on('error', disconnected);
  const applied: string[] = [];
  try {
    await client.query('BEGIN');
    // Serialize one-shot migration jobs against the same database.
    await client.query('SELECT pg_advisory_xact_lock(1676652703)');
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version text PRIMARY KEY,
        checksum text NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT now()
      )`);
    const history = await client.query<{ version: string; checksum: string }>(
      'SELECT version, checksum FROM schema_migrations',
    );
    const recorded = new Map(history.rows.map(({ version, checksum }) => [version, checksum]));
    for (const version of versions) {
      const sql = await readFile(join(directory, version), 'utf8');
      const checksum = createHash('sha256').update(sql).digest('hex');
      if (recorded.has(version)) {
        if (recorded.get(version) !== checksum) throw new Error('Applied migration changed: ' + version);
        continue;
      }
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (version, checksum) VALUES ($1, $2)', [version, checksum]);
      applied.push(version);
    }
    await client.query('COMMIT');
    return applied;
  } catch (error) {
    if (!broken) await client.query('ROLLBACK').catch(() => { broken = true; });
    throw error;
  } finally {
    client.off('error', disconnected);
    client.release(broken);
  }
}
