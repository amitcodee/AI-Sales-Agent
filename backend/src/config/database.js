const { Pool } = require('pg');
const config = require('./env');

const pool = new Pool({
  host: config.db.host,
  port: config.db.port,
  database: config.db.database,
  user: config.db.user,
  password: config.db.password,
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
});

pool.on('error', (err) => {
  console.error('Unexpected database pool error:', err.message);
});

const query = async (text, params) => {
  const start = Date.now();
  try {
    const result = await pool.query(text, params);
    const duration = Date.now() - start;
    if (duration > 1000) {
      console.warn(`Slow query (${duration}ms):`, text.substring(0, 100));
    }
    return result;
  } catch (err) {
    console.error('Database query error:', err.message);
    console.error('Query:', text.substring(0, 200));
    throw err;
  }
};

const getClient = async () => {
  return pool.connect();
};

const transaction = async (callback) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await callback(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
};

const testConnection = async () => {
  try {
    const result = await pool.query('SELECT NOW()');
    console.log('Database connected:', result.rows[0].now);
    return true;
  } catch (err) {
    console.error('Database connection failed:', err.message);
    return false;
  }
};

const autoInit = async () => {
  try {
    // Check if users table exists
    const tableCheck = await pool.query(
      "SELECT EXISTS (SELECT FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'users')"
    );

    if (tableCheck.rows[0].exists) {
      console.log('Database schema already initialized');
      // Ensure admin user exists even if schema was created externally
      const userCheck = await pool.query("SELECT id FROM users WHERE email = 'admin@salesagent.local'");
      if (userCheck.rows.length === 0) {
        const bcrypt = require('bcrypt');
        const hash = await bcrypt.hash('admin123', 12);
        await pool.query(
          "INSERT INTO users (email, password_hash, full_name, role) VALUES ($1, $2, 'Admin User', 'admin') ON CONFLICT (email) DO NOTHING",
          ['admin@salesagent.local', hash]
        );
        console.log('Default admin user created');
      }
      return true;
    }

    console.log('Database schema not found, running auto-initialization...');

    const fs = require('fs');
    const path = require('path');
    const possiblePaths = [
      path.resolve(__dirname, '../../../db'),       // local dev: backend/src/config -> repo/db
      path.resolve(__dirname, '../../sql'),          // Docker: /app/src/config -> /app/sql
      '/app/sql',
    ];

    let dbDir = null;
    for (const p of possiblePaths) {
      if (fs.existsSync(path.join(p, 'init.sql'))) {
        dbDir = p;
        break;
      }
    }

    if (!dbDir) {
      console.error('Could not find init.sql in any of:', possiblePaths);
      return false;
    }

    const initSql = fs.readFileSync(path.join(dbDir, 'init.sql'), 'utf8');
    await pool.query(initSql);
    console.log('Schema created from init.sql');

    const seedPath = path.join(dbDir, 'seed.sql');
    if (fs.existsSync(seedPath)) {
      await pool.query(fs.readFileSync(seedPath, 'utf8'));
      console.log('Seed data inserted from seed.sql');
    }

    return true;
  } catch (err) {
    console.error('Auto-initialization failed:', err.message);
    return false;
  }
};

module.exports = { pool, query, getClient, transaction, testConnection, autoInit };
