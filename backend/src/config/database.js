const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcrypt');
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
    await pool.query('SELECT 1');
    return true;
  } catch (err) {
    console.error('Database connection failed:', err.message);
    return false;
  }
};

// db/ in the repo and backend/sql in the Docker image hold the same files.
const findSqlDir = () => {
  const candidates = [
    path.resolve(__dirname, '../../sql'),
    path.resolve(__dirname, '../../../db'),
  ];
  const dir = candidates.find((p) => fs.existsSync(path.join(p, 'init.sql')));
  if (!dir) throw new Error(`Could not find init.sql in: ${candidates.join(', ')}`);
  return dir;
};

// Creates the schema if needed and applies any migration not yet recorded.
const migrate = async () => {
  const sqlDir = findSqlDir();
  await transaction(async (client) => {
    // Two instances starting together must not both create the schema.
    await client.query('SELECT pg_advisory_xact_lock(727001)');

    const { rows } = await client.query("SELECT to_regclass('public.users') IS NOT NULL AS exists");
    if (!rows[0].exists) {
      await client.query(fs.readFileSync(path.join(sqlDir, 'init.sql'), 'utf8'));
      console.log('Schema created from init.sql');
    }

    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY, name VARCHAR(255) NOT NULL, applied_at TIMESTAMPTZ DEFAULT NOW())`);
    const applied = new Set(
      (await client.query('SELECT version FROM schema_migrations')).rows.map((r) => r.version)
    );

    const migrationsDir = path.join(sqlDir, 'migrations');
    const files = fs.readdirSync(migrationsDir).filter((f) => /^\d+_.*\.sql$/.test(f)).sort();
    for (const file of files) {
      const version = parseInt(file, 10);
      if (applied.has(version)) continue;
      await client.query(fs.readFileSync(path.join(migrationsDir, file), 'utf8'));
      await client.query(
        'INSERT INTO schema_migrations (version, name) VALUES ($1, $2) ON CONFLICT (version) DO NOTHING',
        [version, file.replace(/^\d+_|\.sql$/g, '')]
      );
      console.log(`Applied migration ${file}`);
    }
  });
};

// Earlier versions of seed.sql shipped this hash, which matches no known password.
const BROKEN_SEED_HASH = '$2b$12$LJ3m4ys3Lk0TSwHiVbBDxO8GpWmCnQY9B.m0AOOK0R/JmGsPGMxlO';

const ensureAdmin = async () => {
  const { rows: users } = await pool.query('SELECT id, password_hash FROM users');
  const broken = users.find((u) => u.password_hash === BROKEN_SEED_HASH);
  if (users.length > 0 && !broken) return;

  let password = config.admin.password;
  if (!password) {
    password = config.nodeEnv === 'production' ? crypto.randomBytes(12).toString('base64url') : 'admin123';
    console.warn(`ADMIN_PASSWORD is not set. Initial admin password: ${password} (change it in Settings > Security)`);
  }
  const hash = await bcrypt.hash(password, config.bcrypt.rounds);

  if (broken) {
    await pool.query('UPDATE users SET password_hash = $1 WHERE id = $2', [hash, broken.id]);
    console.log('Repaired the seeded admin password');
  } else {
    await pool.query(
      `INSERT INTO users (email, password_hash, full_name, role) VALUES ($1, $2, 'Admin User', 'admin')
       ON CONFLICT (email) DO NOTHING`,
      [config.admin.email, hash]
    );
    console.log(`Admin user created: ${config.admin.email}`);
  }
};

const autoInit = async () => {
  await migrate();
  await ensureAdmin();
};

module.exports = { pool, query, getClient, transaction, testConnection, autoInit, findSqlDir };
