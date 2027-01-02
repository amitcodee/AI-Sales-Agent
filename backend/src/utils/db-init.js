// Creates the schema, applies pending migrations and creates the admin user.
// Safe to run repeatedly. The API also does this on startup.
const db = require('../config/database');

db.autoInit()
  .then(() => console.log('Database ready'))
  .catch((err) => {
    console.error('Database initialization failed:', err.message);
    process.exitCode = 1;
  })
  .finally(() => db.pool.end());
