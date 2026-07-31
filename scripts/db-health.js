#!/usr/bin/env node
require('dotenv').config({ path: '.env.local', override: true });
const { Pool } = require('pg');

async function main() {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is required. Copy .env.example to .env.local and set your Supabase connection string.');
  }

  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.PGSSLMODE === 'disable' ? false : { rejectUnauthorized: false }
  });

  try {
    const result = await pool.query('select current_database() as database_name, current_user as database_user, now() as connected_at');
    console.log(JSON.stringify({ ok: true, ...result.rows[0] }, null, 2));
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});