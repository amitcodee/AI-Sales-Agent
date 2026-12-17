# n8n Workflow Setup Instructions

## Prerequisites
1. Access to your n8n instance at https://n8n.sukeerat.com
2. PostgreSQL database running and initialized with the Sales Agent schema
3. Backend API running and accessible from n8n

## Step 1: Create Credentials in n8n

### PostgreSQL Credential
- Name: `Sales Agent DB`
- Host: Your PostgreSQL host
- Port: 5432
- Database: ai_sales_agent
- User: sales_agent
- Password: (your password)

### SMTP Credential
- Name: `Sales Agent SMTP`
- Host: Your SMTP host
- Port: 587
- User: Your SMTP username
- Password: Your SMTP password
- Secure: false (or true for port 465)

### IMAP Credential
- Name: `Sales Agent IMAP`
- Host: Your IMAP host
- Port: 993
- User: Your IMAP username
- Password: Your IMAP password
- Secure: true

## Step 2: Set Environment Variables in n8n

Add these environment variables to your n8n instance:
- `API_BASE_URL`: URL of the Sales Agent backend API (e.g., http://backend:3001)
- `WEBHOOK_SECRET`: Same value as N8N_WEBHOOK_SECRET in your .env
- `OLLAMA_BASE_URL`: URL of Ollama (e.g., http://localhost:11434)
- `OLLAMA_MODEL`: Model name (e.g., mistral)
- `SMTP_FROM_EMAIL`: Sender email address
- `NOTIFY_EMAIL_1`: First admin notification email
- `NOTIFY_EMAIL_2`: Second admin notification email

## Step 3: Import Workflows

1. Go to n8n > Workflows
2. Click "Import from File" for each JSON file
3. After import, update credential references:
   - Replace `POSTGRES_CREDENTIAL_ID` with your PostgreSQL credential
   - Replace `SMTP_CREDENTIAL_ID` with your SMTP credential
   - Replace `IMAP_CREDENTIAL_ID` with your IMAP credential
4. Test each workflow individually before activating

## Workflow Import Order (recommended)

1. 15-crm-synchronization.json (background sync)
2. 16-error-monitoring.json (error handling)
3. 14-admin-notifications.json (notifications)
4. 01-lead-discovery.json
5. 02-lead-qualification.json
6. 03-business-research.json
7. 04-email-discovery.json
8. 05-email-verification.json
9. 06-ai-email-generation.json
10. 07-email-approval.json
11. 08-smtp-email-sending.json
12. 09-follow-up-scheduler.json
13. 10-imap-reply-detection.json
14. 11-reply-classification.json
15. 12-meeting-detection.json
16. 13-meeting-confirmation.json
17. 17-daily-performance-report.json

## Step 4: Activate Workflows

Start with utility workflows first, then enable pipeline workflows one at a time.
Test with controlled data before enabling automatic discovery.

## Important Notes

- NEVER activate lead discovery with high volume before testing
- Start with manual_approval mode (auto_send_enabled = false)
- Monitor the Error Monitoring workflow for issues
- Check workflow execution logs in n8n regularly
- The Daily Performance Report runs at 9 AM server time
