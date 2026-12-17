#!/bin/bash
# ==============================================
# AI Sales Agent - Database Backup Script
# ==============================================
set -e

# Load environment
if [ -f "../.env" ]; then
  export $(grep -v '^#' ../.env | xargs)
elif [ -f ".env" ]; then
  export $(grep -v '^#' .env | xargs)
fi

DB_HOST="${POSTGRES_HOST:-localhost}"
DB_PORT="${POSTGRES_PORT:-5432}"
DB_NAME="${POSTGRES_DB:-ai_sales_agent}"
DB_USER="${POSTGRES_USER:-sales_agent}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
TIMESTAMP=$(date +%Y%m%d_%H%M%S)
BACKUP_FILE="${BACKUP_DIR}/${DB_NAME}_${TIMESTAMP}.sql"

mkdir -p "$BACKUP_DIR"

echo "Backing up database: ${DB_NAME}"
echo "Host: ${DB_HOST}:${DB_PORT}"
echo "File: ${BACKUP_FILE}"

PGPASSWORD="${POSTGRES_PASSWORD}" pg_dump \
  -h "$DB_HOST" \
  -p "$DB_PORT" \
  -U "$DB_USER" \
  -d "$DB_NAME" \
  --no-owner \
  --no-privileges \
  -f "$BACKUP_FILE"

if [ $? -eq 0 ]; then
  gzip "$BACKUP_FILE" 2>/dev/null || true
  FINAL_FILE="${BACKUP_FILE}"
  [ -f "${BACKUP_FILE}.gz" ] && FINAL_FILE="${BACKUP_FILE}.gz"

  echo "Backup complete: ${FINAL_FILE}"
  echo "Size: $(du -h "$FINAL_FILE" | cut -f1)"

  # Keep only last 30 backups
  ls -t "${BACKUP_DIR}"/${DB_NAME}_*.sql* 2>/dev/null | tail -n +31 | xargs rm -f 2>/dev/null
  echo "Old backups cleaned (keeping last 30)"
else
  echo "ERROR: Backup failed!"
  exit 1
fi
