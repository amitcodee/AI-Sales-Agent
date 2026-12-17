# TECHNICAL DECISIONS - AI Sales Agent

## D-001: No Docker locally, use Docker Compose for deployment only
- Docker is not installed on dev machine
- Development will use local Node.js + local PostgreSQL
- Docker Compose config created for Coolify/production deployment
- Local dev uses .env for config

## D-002: Reuse existing n8n at https://n8n.sukeerat.com/
- Never create duplicate n8n installation
- Generate importable JSON workflow files
- Use placeholder credentials in workflows
- Document manual import instructions

## D-003: PostgreSQL local dev + Docker for production
- Dev: local PostgreSQL or Docker PostgreSQL container
- Production: PostgreSQL container via Coolify
- Same schema, different connection strings via .env

## D-004: Ollama for all AI tasks
- No paid AI API dependency in production
- Ollama must be installed separately (local or on VPS)
- Backend gracefully handles Ollama being unavailable
