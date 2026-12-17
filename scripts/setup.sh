#!/bin/bash
# ==============================================
# AI Sales Agent - Setup Script
# ==============================================
set -e

echo "=================================="
echo "AI Sales Agent - Setup"
echo "=================================="

# Check prerequisites
echo ""
echo "Checking prerequisites..."

command -v node >/dev/null 2>&1 || { echo "ERROR: Node.js is required. Install from https://nodejs.org"; exit 1; }
command -v npm >/dev/null 2>&1 || { echo "ERROR: npm is required."; exit 1; }

NODE_VERSION=$(node -v | sed 's/v//' | cut -d. -f1)
if [ "$NODE_VERSION" -lt 18 ]; then
  echo "ERROR: Node.js 18+ required (found v$(node -v))"
  exit 1
fi

echo "  Node.js: $(node -v)"
echo "  npm: $(npm -v)"

# Check for .env
if [ ! -f ".env" ]; then
  echo ""
  echo "Creating .env from .env.example..."
  cp .env.example .env
  echo "IMPORTANT: Edit .env with your configuration before proceeding."
  echo "At minimum, set POSTGRES_PASSWORD and JWT_SECRET."
  exit 0
fi

# Install backend dependencies
echo ""
echo "Installing backend dependencies..."
cd backend && npm install && cd ..

# Install dashboard dependencies
echo ""
echo "Installing dashboard dependencies..."
cd dashboard && npm install && cd ..

# Check PostgreSQL
echo ""
echo "Checking PostgreSQL connection..."
if node -e "
const { Pool } = require('./backend/node_modules/pg');
require('dotenv').config();
const pool = new Pool({
  host: process.env.POSTGRES_HOST, port: process.env.POSTGRES_PORT,
  database: process.env.POSTGRES_DB, user: process.env.POSTGRES_USER,
  password: process.env.POSTGRES_PASSWORD
});
pool.query('SELECT 1').then(() => { console.log('  PostgreSQL: Connected'); pool.end(); }).catch(e => { console.log('  PostgreSQL: Not available (' + e.message + ')'); pool.end(); process.exit(1); });
" 2>/dev/null; then
  echo "Initializing database..."
  cd backend && node src/utils/db-init.js && cd ..
else
  echo ""
  echo "WARNING: PostgreSQL not available."
  echo "Options:"
  echo "  1. Install PostgreSQL locally"
  echo "  2. Use Docker: docker run -d -p 5432:5432 -e POSTGRES_PASSWORD=your_password -e POSTGRES_DB=ai_sales_agent postgres:16-alpine"
  echo "  3. Use docker-compose: docker compose up postgres"
  echo ""
  echo "After PostgreSQL is ready, run: cd backend && npm run db:init"
fi

# Check Ollama
echo ""
echo "Checking Ollama..."
if curl -s http://localhost:11434/api/version >/dev/null 2>&1; then
  echo "  Ollama: Running"
  echo "  Pulling model..."
  curl -s http://localhost:11434/api/pull -d '{"name":"mistral"}' >/dev/null 2>&1 &
else
  echo "  Ollama: Not running"
  echo "  Install from https://ollama.ai and run: ollama pull mistral"
fi

echo ""
echo "=================================="
echo "Setup complete!"
echo ""
echo "To start development:"
echo "  Terminal 1: cd backend && npm run dev"
echo "  Terminal 2: cd dashboard && npm run dev"
echo ""
echo "Dashboard: http://localhost:5173"
echo "API: http://localhost:3001"
echo "Login: admin@salesagent.local / admin123"
echo "=================================="
