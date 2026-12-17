/**
 * Database initialization utility
 * Run: node src/utils/db-init.js
 * Creates all tables and default data
 */
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');
require('dotenv').config({ path: path.resolve(__dirname, '../../../.env') });

async function initDatabase() {
  const pool = new Pool({
    host: process.env.POSTGRES_HOST || 'localhost',
    port: parseInt(process.env.POSTGRES_PORT, 10) || 5432,
    database: process.env.POSTGRES_DB || 'ai_sales_agent',
    user: process.env.POSTGRES_USER || 'sales_agent',
    password: process.env.POSTGRES_PASSWORD || '',
  });

  try {
    console.log('Testing database connection...');
    await pool.query('SELECT NOW()');
    console.log('Connected to PostgreSQL');

    // Run init.sql
    const initSql = fs.readFileSync(path.resolve(__dirname, '../../../db/init.sql'), 'utf8');
    console.log('Running schema initialization...');
    await pool.query(initSql);
    console.log('Schema created successfully');

    // Run seed.sql
    const seedSql = fs.readFileSync(path.resolve(__dirname, '../../../db/seed.sql'), 'utf8');
    console.log('Running seed data...');
    await pool.query(seedSql);
    console.log('Seed data inserted');

    // Verify tables
    const tables = await pool.query(`
      SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public' ORDER BY table_name
    `);
    console.log(`\nCreated ${tables.rows.length} tables:`);
    tables.rows.forEach(t => console.log(`  - ${t.table_name}`));

    console.log('\nDatabase initialization complete!');
  } catch (err) {
    console.error('Database initialization failed:', err.message);
    if (err.message.includes('does not exist')) {
      console.error('\nThe database may not exist yet. Create it first:');
      console.error(`  createdb ${process.env.POSTGRES_DB || 'ai_sales_agent'}`);
      console.error('  OR');
      console.error(`  psql -c "CREATE DATABASE ${process.env.POSTGRES_DB || 'ai_sales_agent'}"`);
    }
    process.exit(1);
  } finally {
    await pool.end();
  }
}

initDatabase();
