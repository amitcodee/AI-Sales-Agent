# Autonomous AI Sales Agent - Architecture & Implementation Plan

> This is the original plan. As built, the pipeline logic lives in `backend/src/services/pipeline.js` and the n8n workflows only trigger it. See [README.md](README.md) for the current picture.

## System Overview

An autonomous sales pipeline that discovers leads, researches businesses, finds emails, crafts personalized cold emails, sends them via SMTP, handles follow-ups, detects replies/meetings, and provides a CRM dashboard. Runs locally with no paid AI API dependencies.

---

## Tech Stack

| Layer | Technology |
|---|---|
| Workflow Orchestration | n8n (self-hosted) |
| Local AI (LLM) | Ollama (mistral / llama3) |
| Database | PostgreSQL |
| Email Sending | SMTP (configurable provider) |
| Email Reading | IMAP (for reply detection) |
| Backend API | Node.js + Express |
| CRM Dashboard | React + Tailwind CSS |
| Containerization | Docker Compose |

---

## Architecture Diagram

```
+--------------------------------------------------+
|                   n8n WORKFLOWS                   |
|                                                   |
|  [1. Lead Discovery] --> [2. Business Research]   |
|         |                        |                |
|         v                        v                |
|  [3. Email Discovery] --> [4. Email Verification] |
|         |                                         |
|         v                                         |
|  [5. AI Email Generation (Ollama)]                |
|         |                                         |
|         v                                         |
|  [6. SMTP Send] --> [7. Follow-up Scheduler]      |
|                                                   |
|  [8. Reply Detection (IMAP)] --> [9. Meeting Det] |
|         |                            |            |
|         v                            v            |
|  [10. Notifications] -----> [CRM Update]          |
+--------------------------------------------------+
        |               |               |
        v               v               v
   +--------+    +----------+    +----------+
   | Ollama |    | Postgres |    |  SMTP/   |
   | (Local |    |   DB     |    |  IMAP    |
   |  AI)   |    |          |    |          |
   +--------+    +----------+    +----------+
                        |
                        v
              +------------------+
              |  Backend API     |
              |  (Express.js)    |
              +------------------+
                        |
                        v
              +------------------+
              |  CRM Dashboard   |
              |  (React)         |
              +------------------+
```

---

## Database Schema (PostgreSQL)

### Tables

**leads**
- id (PK, UUID)
- company_name, website, industry, location
- source (where discovered)
- status (new | researched | contacted | replied | meeting | converted | unsubscribed)
- created_at, updated_at

**contacts**
- id (PK, UUID)
- lead_id (FK -> leads)
- first_name, last_name, role, email
- email_verified (boolean), verification_method
- linkedin_url
- created_at

**research**
- id (PK, UUID)
- lead_id (FK -> leads)
- summary (AI-generated business summary)
- pain_points, tech_stack, recent_news
- raw_data (JSONB)
- created_at

**email_campaigns**
- id (PK, UUID)
- contact_id (FK -> contacts)
- subject, body, email_type (initial | follow_up_1 | follow_up_2 | follow_up_3)
- personalization_data (JSONB)
- status (draft | sent | delivered | opened | replied | bounced)
- sent_at, opened_at, replied_at
- created_at

**replies**
- id (PK, UUID)
- campaign_id (FK -> email_campaigns)
- raw_body, sentiment (positive | neutral | negative)
- has_meeting_intent (boolean)
- ai_summary
- received_at

**meetings**
- id (PK, UUID)
- reply_id (FK -> replies)
- contact_id (FK -> contacts)
- proposed_time, confirmed_time
- status (detected | confirmed | completed | cancelled)
- created_at

**notifications**
- id (PK, UUID)
- type (reply | meeting | bounce | milestone)
- payload (JSONB)
- notified_emails (text[])
- sent_at

**settings**
- key (PK), value (JSONB)
- (stores SMTP config, IMAP config, notification emails, Ollama model prefs, etc.)

---

## Folder Structure

```
AI-Sales-Agent/
|
|-- docker-compose.yml          # All services orchestration
|-- .env.example                # Environment variables template
|-- .env                        # Local env (gitignored)
|
|-- n8n/
|   |-- workflows/
|   |   |-- 01-lead-discovery.json
|   |   |-- 02-business-research.json
|   |   |-- 03-email-discovery.json
|   |   |-- 04-email-verification.json
|   |   |-- 05-email-generation.json
|   |   |-- 06-smtp-send.json
|   |   |-- 07-follow-up-scheduler.json
|   |   |-- 08-reply-detection.json
|   |   |-- 09-meeting-detection.json
|   |   |-- 10-notifications.json
|   |   |-- main-pipeline.json      # Master workflow linking all
|   |-- credentials/                 # n8n credential configs (gitignored)
|
|-- db/
|   |-- init.sql                     # Full schema creation
|   |-- seed.sql                     # Sample/test data
|   |-- migrations/                  # Incremental schema changes
|
|-- backend/
|   |-- package.json
|   |-- src/
|   |   |-- index.js                 # Express app entry
|   |   |-- config/
|   |   |   |-- database.js          # PG connection pool
|   |   |   |-- env.js               # Environment config
|   |   |-- routes/
|   |   |   |-- leads.js
|   |   |   |-- contacts.js
|   |   |   |-- campaigns.js
|   |   |   |-- replies.js
|   |   |   |-- meetings.js
|   |   |   |-- analytics.js
|   |   |   |-- settings.js
|   |   |-- services/
|   |   |   |-- ollama.js            # Ollama API wrapper
|   |   |   |-- email-verifier.js    # Email verification logic
|   |   |   |-- scraper.js           # Web scraping utilities
|   |   |-- middleware/
|   |   |   |-- errorHandler.js
|
|-- dashboard/
|   |-- package.json
|   |-- src/
|   |   |-- App.jsx
|   |   |-- main.jsx
|   |   |-- components/
|   |   |   |-- Layout.jsx
|   |   |   |-- Sidebar.jsx
|   |   |   |-- StatsCards.jsx
|   |   |   |-- LeadTable.jsx
|   |   |   |-- CampaignView.jsx
|   |   |   |-- ReplyInbox.jsx
|   |   |   |-- MeetingCalendar.jsx
|   |   |   |-- PipelineChart.jsx
|   |   |   |-- SettingsPanel.jsx
|   |   |-- pages/
|   |   |   |-- Dashboard.jsx
|   |   |   |-- Leads.jsx
|   |   |   |-- Campaigns.jsx
|   |   |   |-- Replies.jsx
|   |   |   |-- Meetings.jsx
|   |   |   |-- Settings.jsx
|   |   |-- hooks/
|   |   |   |-- useApi.js
|   |   |-- utils/
|   |       |-- api.js
|
|-- ollama/
|   |-- modelfiles/
|   |   |-- sales-email.modelfile     # Custom Ollama modelfile for email gen
|   |   |-- research-summary.modelfile # Modelfile for research summarization
|   |-- prompts/
|       |-- cold-email.txt
|       |-- follow-up-1.txt
|       |-- follow-up-2.txt
|       |-- follow-up-3.txt
|       |-- reply-analysis.txt
|       |-- meeting-detection.txt
|       |-- research-summary.txt
|
|-- scripts/
|   |-- setup.sh                      # One-command setup
|   |-- import-workflows.sh           # Import n8n workflows
|   |-- backup-db.sh
|   |-- test-smtp.sh
```

---

## Implementation Plan (Phased)

### Phase 1: Foundation (Infrastructure)
1. Create `docker-compose.yml` with PostgreSQL, n8n, Ollama services
2. Write `.env.example` with all config variables
3. Create `db/init.sql` with full schema
4. Set up backend Express API with database connection
5. Verify Ollama runs locally and responds to prompts
6. Write `scripts/setup.sh` for one-command bootstrap

### Phase 2: Lead Discovery & Research (n8n Workflows 1-2)
1. **Workflow 01 - Lead Discovery**: Scrape public directories (Google Maps, Yellow Pages, industry directories) using n8n HTTP nodes + cheerio
2. **Workflow 02 - Business Research**: For each lead, scrape their website, extract key info, send to Ollama for summarization (pain points, tech stack, recent news)
3. Store all results in PostgreSQL via n8n Postgres nodes
4. Backend API endpoints: `GET/POST /api/leads`, `GET /api/research/:leadId`

### Phase 3: Email Discovery & Verification (Workflows 3-4)
1. **Workflow 03 - Email Discovery**: Pattern-based email guessing (first.last@domain), scrape contact pages, check public sources
2. **Workflow 04 - Email Verification**: MX record check, SMTP handshake verification (RCPT TO without sending), disposable email detection
3. Backend service: `email-verifier.js`
4. API endpoints: `GET/POST /api/contacts`

### Phase 4: AI Email Generation & Sending (Workflows 5-6)
1. Create Ollama prompt templates for cold emails and follow-ups
2. **Workflow 05 - Email Generation**: Pull research data + contact info, construct prompt, call Ollama, store generated email
3. **Workflow 06 - SMTP Send**: Send via configured SMTP, update campaign status
4. Rate limiting and daily send caps
5. API endpoints: `GET/POST /api/campaigns`

### Phase 5: Follow-ups & Reply Detection (Workflows 7-8-9)
1. **Workflow 07 - Follow-up Scheduler**: Cron-triggered, checks campaigns needing follow-up (Day 3, 7, 14), generates follow-up via Ollama, sends
2. **Workflow 08 - Reply Detection**: IMAP polling, matches incoming emails to campaigns, stores replies
3. **Workflow 09 - Meeting Detection**: Passes reply text to Ollama to detect meeting intent, extracts proposed times
4. Auto-pause follow-ups when reply detected
5. API endpoints: `GET /api/replies`, `GET /api/meetings`

### Phase 6: Notifications (Workflow 10)
1. **Workflow 10 - Notifications**: Triggered by reply/meeting/bounce events
2. Sends notification emails to two configured accounts
3. Configurable notification preferences in settings table

### Phase 7: CRM Dashboard
1. Set up React + Vite + Tailwind
2. **Dashboard page**: Pipeline funnel, conversion stats, recent activity
3. **Leads page**: Table with search/filter, status management
4. **Campaigns page**: Email campaign viewer, status tracking
5. **Replies page**: Inbox-style view with sentiment badges
6. **Meetings page**: Calendar view of detected meetings
7. **Settings page**: SMTP/IMAP config, notification emails, Ollama model selection
8. Analytics charts (leads over time, reply rates, conversion funnel)

### Phase 8: Polish & Hardening
1. Error handling and retry logic in all workflows
2. Logging and monitoring
3. Email unsubscribe handling
4. Rate limiting and anti-spam compliance (CAN-SPAM headers)
5. Database backups script
6. Documentation

---

## Key Design Decisions

1. **n8n as orchestrator**: Visual workflow builder makes the pipeline inspectable and modifiable without code changes. Supports cron, webhooks, and 400+ integrations.

2. **Ollama for all AI tasks**: Zero API cost. Models used:
   - `mistral` or `llama3` for email generation and research summarization
   - Custom modelfiles with system prompts tuned for sales context

3. **IMAP polling over webhooks**: More universally compatible. n8n's IMAP trigger node polls at configurable intervals.

4. **Separate backend API**: Decouples dashboard from n8n. n8n writes to DB, API reads from DB. Allows future integrations.

5. **Follow-up cadence**: 3-touch sequence (Day 0, 3, 7) with optional Day 14. Stops on reply or unsubscribe.

6. **Email verification without paid services**: MX lookup + SMTP RCPT TO check. Not 100% accurate but free and sufficient.

---

## Environment Variables

```
# PostgreSQL
POSTGRES_HOST=postgres
POSTGRES_PORT=5432
POSTGRES_DB=sales_agent
POSTGRES_USER=sales
POSTGRES_PASSWORD=

# n8n
N8N_PORT=5678
N8N_BASIC_AUTH_USER=
N8N_BASIC_AUTH_PASSWORD=

# Ollama
OLLAMA_HOST=ollama
OLLAMA_PORT=11434
OLLAMA_MODEL=mistral

# SMTP (Outgoing)
SMTP_HOST=
SMTP_PORT=587
SMTP_USER=
SMTP_PASSWORD=
SMTP_FROM_NAME=
SMTP_FROM_EMAIL=

# IMAP (Incoming)
IMAP_HOST=
IMAP_PORT=993
IMAP_USER=
IMAP_PASSWORD=

# Notifications
NOTIFY_EMAIL_1=
NOTIFY_EMAIL_2=

# Backend
API_PORT=3001

# Dashboard
DASHBOARD_PORT=3000
```
