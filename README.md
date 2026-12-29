# AI Sales Agent

Finds businesses, researches their websites with a local AI model, drafts personal emails, sends them once you approve, follows up, and sorts the replies. Everything is managed from a web dashboard, and no paid AI service is needed.

## How it works

| Step | What happens | n8n workflow |
|---|---|---|
| Discover | Imports businesses that list a website in OpenStreetMap (off until configured in Settings > Leads) | 01, daily |
| Prepare | Scores the lead, researches its website, finds and checks email addresses, drafts an email | 15, every 15 min |
| Approve | **You** approve, edit or reject each draft in the approval queue | |
| Send | Sends approved emails during working hours, an even share of the daily limit each hour, within the per-domain limit | 08, every 10 min |
| Follow up | Drafts up to three follow-ups, each approved like the first | 09, hourly |
| Reply | Reads replies, classifies them, records meeting requests and alerts you | 10, every 5 min |

A reply stops the sequence. An opt-out or a hard bounce blocks the address for good. An out-of-office reply changes nothing.

The rules live in `backend/src/services/pipeline.js`. The backend starts them itself on a schedule (`backend/src/services/scheduler.js`), and the same jobs can be started by hand on the Workflows page. n8n is optional.

## Run with Docker

```bash
cp .env.example .env     # then edit it, see below
docker compose up -d --build
```

Open http://localhost:3000. The database is created, and upgraded after updates, when the backend starts.

## Run for development

Needs Node.js 22.12 or newer, and PostgreSQL 14 or newer.

```bash
cp .env.example .env
cd backend && npm install && npm run dev       # API on :3001
cd dashboard && npm install && npm run dev     # dashboard on :5173
```

`npm run db:seed` in `backend/` adds sample leads.

## Configuration

Set these in `.env` before going live:

| Variable | Notes |
|---|---|
| `POSTGRES_PASSWORD` | Required |
| `JWT_SECRET` | Long random string. If unset in production, everyone is logged out on each restart. Also encrypts mail passwords saved in the dashboard: enter those again after changing it |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | First login. Without a password, production prints a random one in the backend log |
| `N8N_WEBHOOK_SECRET` | Shared with n8n. Webhooks are refused until the placeholder is replaced |
| `SMTP_*`, `IMAP_*` | Mailbox used for sending and for reading replies. Can also be set in Settings > Connections, which then takes priority |
| `OLLAMA_BASE_URL`, `OLLAMA_MODEL` | Ollama server. Run `ollama pull mistral` on it first |
| `NOTIFY_EMAIL_1`, `NOTIFY_EMAIL_2` | Who gets alerts and the daily report |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_WHATSAPP_FROM`, `NOTIFY_WHATSAPP`, `TWILIO_CONTENT_SID` | WhatsApp alerts for meetings and urgent problems. Easier to enter in Settings > Connections |
| `TRUST_PROXY_HOPS` | Reverse proxies in front of the API. Use 2 for Coolify plus the bundled nginx |

Then in the dashboard: test the connections, fill in **Settings > Company** (the AI uses your services when writing), set your time zone under **Sending**, and change the password. The schedule needs no setup: the backend runs it. To let n8n run it instead, set `SCHEDULER=off` and follow [n8n/WORKFLOW_SETUP.md](n8n/WORKFLOW_SETUP.md).

## Tests

```bash
cd backend && npm test
```

This starts a temporary PostgreSQL by itself. The AI model, mail server, DNS and lead websites are simulated, so no real email is sent.

## Before you email strangers

Cold email is regulated (CAN-SPAM, GDPR, India's DPDP Act and others). Depending on the country you may need prior consent, a postal address in the signature, or a documented legal basis. The app adds an opt-out line and honours opt-outs. The rest is up to you.

"Verified" means the domain accepts mail, not that the mailbox exists. Start with a low daily limit and watch the bounces.

## More

[ARCHITECTURE.md](ARCHITECTURE.md) · [CHANGELOG.md](CHANGELOG.md) · [TEST_REPORT.md](TEST_REPORT.md) · [BLOCKERS.md](BLOCKERS.md) · backups: `scripts/backup-db.sh`
