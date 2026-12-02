import { seedDemo } from '../modules/identity/index.js';
import { migrate } from './migrate.js';
import { createPool } from './pool.js';

const pool = createPool();
try {
  const applied = await migrate(pool);
  if (process.env.DEMO_ACCOUNTS === 'true') await seedDemo(pool);
  console.log(applied.length ? 'Applied migrations: ' + applied.join(', ') : 'No pending migrations.');
} finally {
  await pool.end();
}
