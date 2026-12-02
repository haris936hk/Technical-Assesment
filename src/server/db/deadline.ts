import { AsyncLocalStorage } from 'node:async_hooks';
import { performance } from 'node:perf_hooks';
import type { Pool, PoolClient, QueryResult, QueryResultRow } from 'pg';
import { ApiError } from '../errors.js';

// Leave time for HTTP response handling within the public 5 s / 2 s budgets.
export const API_DB_BUDGET_MS = 4_750;
export const READY_DB_BUDGET_MS = 1_750;

interface SqlClient {
  query<R extends QueryResultRow = QueryResultRow>(sql: string, values?: unknown[]): Promise<QueryResult<R>>;
}

export interface Database extends SqlClient {
  transaction<T>(work: (client: SqlClient) => Promise<T>): Promise<T>;
}

interface Budget { duration: number; end?: number }
const budgets = new AsyncLocalStorage<Budget>();

export function withDatabaseDeadline<T>(duration: number, work: () => T): T {
  return budgets.run({ duration }, work);
}

function unavailable() {
  return new ApiError(503, 'database_unavailable', 'The database is temporarily unavailable. Try again.');
}

function isDependencyFailure(error: unknown): boolean {
  if (error instanceof ApiError) return error.code === 'database_unavailable';
  if (!(error instanceof Error)) return false;
  const { code } = error as Error & { code?: string };
  if (code?.startsWith('08')) return true;
  if (code && ['ECONNREFUSED', 'ECONNRESET', 'EPIPE', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH', '57P01', '57P02', '57P03', '53300', '57014', '55P03'].includes(code)) return true;
  return /^(Connection terminated|timeout exceeded when trying to connect)/i.test(error.message);
}

function remaining(): number {
  const budget = budgets.getStore();
  if (!budget) throw new Error('Database use requires a request budget.');
  // Multipart routes begin database work after reading and validating input.
  const now = performance.now();
  budget.end ??= now + budget.duration;
  return Math.max(0, Math.ceil(budget.end - now));
}

function bounded<T>(start: () => Promise<T>, releaseLate?: (value: T) => void): Promise<T> {
  const time = remaining();
  if (!time) return Promise.reject(unavailable());
  const { promise, resolve, reject } = Promise.withResolvers<T>();
  let expired = false;
  const timer = setTimeout(() => { expired = true; reject(unavailable()); }, time);
  Promise.resolve().then(start).then(value => {
    clearTimeout(timer);
    if (expired) releaseLate?.(value);
    else resolve(value);
  }, error => {
    clearTimeout(timer);
    reject(error);
  });
  return promise;
}

export function requestDatabase(pool: Pool): Database {
  async function useClient<T>(work: (client: SqlClient) => Promise<T>): Promise<T> {
    let native: PoolClient;
    try {
      native = await bounded(() => pool.connect(), client => client.release(true));
    } catch (error) {
      if (isDependencyFailure(error)) throw unavailable();
      throw error;
    }
    let discard = false;
    // pg only listens for socket errors on idle clients. A checked-out
    // client can disconnect between statements as well as during a query.
    const disconnected = () => { discard = true; };
    native.on('error', disconnected);
    const client: SqlClient = {
      async query<R extends QueryResultRow>(sql: string, values?: unknown[]) {
        if (discard) throw unavailable();
        try {
          return await bounded(() => native.query<R>(sql, values));
        } catch (error) {
          if (!discard && !isDependencyFailure(error)) throw error;
          discard = true;
          throw unavailable();
        }
      },
    };
    try { return await work(client); }
    finally {
      native.off('error', disconnected);
      native.release(discard);
    }
  }

  return {
    query: (sql, values) => useClient(client => client.query(sql, values)),
    transaction: work => useClient(async client => {
      await client.query('BEGIN');
      try {
        const timeout = String(remaining());
        await client.query("SELECT set_config('statement_timeout', $1, true), set_config('lock_timeout', $1, true)", [timeout]);
        const result = await work(client);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        if (!isDependencyFailure(error)) await client.query('ROLLBACK').catch(() => undefined);
        throw error;
      }
    }),
  };
}
