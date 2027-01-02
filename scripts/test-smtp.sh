#!/bin/bash
# ==============================================
# AI Sales Agent - SMTP Test Script
# ==============================================

if [ -f "../.env" ]; then
  export $(grep -v '^#' ../.env | xargs)
elif [ -f ".env" ]; then
  export $(grep -v '^#' .env | xargs)
fi

API_URL="${API_BASE_URL:-http://localhost:3001}"
TO_EMAIL="${1:-$NOTIFY_EMAIL_1}"

if [ -z "$TO_EMAIL" ]; then
  echo "Usage: ./test-smtp.sh <recipient-email>"
  echo "Or set NOTIFY_EMAIL_1 in .env"
  exit 1
fi

echo "Testing SMTP..."
echo "API: ${API_URL}"
echo "To: ${TO_EMAIL}"

# First login to get token
TOKEN=$(curl -s "${API_URL}/api/auth/login" \
  -H "Content-Type: application/json" \
  -d "{\"email\":\"${ADMIN_EMAIL:-admin@salesagent.local}\",\"password\":\"${ADMIN_PASSWORD:-admin123}\"}" | \
  grep -o '"token":"[^"]*"' | cut -d'"' -f4)

if [ -z "$TOKEN" ]; then
  echo "ERROR: Failed to authenticate. Is the backend running?"
  exit 1
fi

# Test SMTP connection
echo ""
echo "Testing SMTP connection..."
curl -s "${API_URL}/api/integrations/test/smtp" \
  -H "Authorization: Bearer ${TOKEN}" \
  -X POST | python3 -m json.tool 2>/dev/null || echo "(raw response above)"

# Send test email
echo ""
echo "Sending test email..."
curl -s "${API_URL}/api/integrations/test/smtp/send" \
  -H "Authorization: Bearer ${TOKEN}" \
  -H "Content-Type: application/json" \
  -X POST \
  -d "{\"to_email\":\"${TO_EMAIL}\"}" | python3 -m json.tool 2>/dev/null || echo "(raw response above)"

echo ""
echo "Done. Check ${TO_EMAIL} for the test email."
