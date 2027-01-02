# n8n Setup

**n8n is optional.** The backend starts the scheduled jobs itself (lead search at 6:00 and the report at 9:00 in the sending time zone, the rest every few minutes), and catches up after a restart. Use this guide only if you want n8n to drive the schedule instead, or to call single steps from your own automations.

To let n8n drive the schedule, set `SCHEDULER=off` in the backend's `.env` and restart it. If both run, nothing is sent twice, but the daily report can arrive twice: then deactivate 01, 08, 09, 10, 15 and 17 in n8n.

The workflows only call the Sales Agent API. They need no database, SMTP, IMAP or Ollama credentials in n8n.

If you imported an earlier version, delete those workflows first. They never worked and overlap with these.

## 1. Credential and address

Create one credential of type **Header Auth** in n8n, named `Sales Agent Webhook`:

| Field | Value |
|---|---|
| Name | `X-Webhook-Secret` |
| Value | Same as `N8N_WEBHOOK_SECRET` (or `WEBHOOK_SECRET`) of the backend |

The workflows call `http://ai-sales-backend:3001`. That works when n8n shares a Docker network with the backend. Otherwise replace it in the files with the backend's public address before importing. No environment variables and no n8n restart are needed.

## 2. Import

Import the files from `n8n/workflows/` with "Import from File", and select the credential in the "Call Backend" node of 01, 08, 09, 10, 15, 16 and 17. These run on a schedule and drive the pipeline:

| File | Runs | Does |
|---|---|---|
| 01 | Daily | Imports new leads (does nothing until enabled in Settings > Leads) |
| 15 | Every 15 min | Takes up to 5 leads from new to drafted email |
| 08 | Every 10 min | Sends approved emails |
| 09 | Hourly | Drafts due follow-ups |
| 10 | Every 5 min | Reads and classifies replies |
| 17 | 9 AM, n8n's time zone | Emails the daily report |

16 reports failures: select it as the error workflow in the settings of each workflow above.

02 to 07 and 11 to 14 are optional. Each exposes a single step as an n8n webhook, for your own automations. Callers must send the secret in an `X-Webhook-Secret` header:

| File | Path | Body |
|---|---|---|
| 02, 03, 04, 05 | `qualify-lead`, `research-lead`, `discover-emails`, `verify-emails` | `lead_id` |
| 06 | `generate-email` | `contact_id`, or `campaign_id` with `email_type` |
| 07 | `approve-email` | `message_id`. This approves the email for sending |
| 11, 12 | `classify-reply`, `detect-meeting` | `reply_id` |
| 13 | `meeting-confirmation` | `meeting_id`, `status`, `confirmed_date`, `meeting_link` |
| 14 | `notify-admin` | `type`, `title`, `body` |

## 3. Turn on, in this order

1. Run 10 and 17 by hand and check the result on the dashboard's Workflows page.
2. Activate 10, 15 and 16. Review the first drafts in the approval queue.
3. Activate 08 and 09 once you are happy with them. **From then on, anything you approve is really sent.**
4. Activate 01 last.

Leave "Send without approval" off until you trust the drafts.
