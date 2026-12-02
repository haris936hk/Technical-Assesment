import { Pool } from 'pg';
import { API_DB_BUDGET_MS, READY_DB_BUDGET_MS } from './deadline.js';

export function createPool(connectionString = process.env.DATABASE_URL) {
  if (!connectionString) throw new Error('DATABASE_URL is required.');
  return new Pool({ connectionString, max: 10, connectionTimeoutMillis: 5_000 });
}

export function createRequestPool(connectionString = process.env.DATABASE_URL) {
  if (!connectionString) throw new Error('DATABASE_URL is required.');
  return new Pool({
    connectionString,
    max: 10,
    connectionTimeoutMillis: READY_DB_BUDGET_MS - 100,
    statement_timeout: API_DB_BUDGET_MS - 100,
    lock_timeout: API_DB_BUDGET_MS - 100,
  });
}
