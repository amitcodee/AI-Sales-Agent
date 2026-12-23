// Inserts sample leads for development.
const fs = require('fs');
const path = require('path');
const db = require('../config/database');

db.autoInit()
  .then(() => db.pool.query(fs.readFileSync(path.join(db.findSqlDir(), 'seed.sql'), 'utf8')))
  .then(() => console.log('Sample data inserted'))
  .catch((err) => {
    console.error('Seeding failed:', err.message);
    process.exitCode = 1;
  })
  .finally(() => db.pool.end());
