# CHANGELOG - AI Sales Agent

## 2026-12-30 - Phone numbers, and WhatsApp through OpenWA

### Added
- A lead has a phone number. Research takes it from the business's website: a "tel:" link first, then a number written anywhere on the page, the header and footer included. The AI web search reports the number it saw too. It is shown on the lead page and in the leads list, and is in the CSV export. Leads that were already researched get their number on upgrade
- Settings > Connections has "WhatsApp to leads (OpenWA)": the address and API key of your own [OpenWA](https://github.com/rmyndharis/OpenWA) server and the message text
- "Connect WhatsApp" there links the phone without leaving the dashboard: it shows the QR code to scan, or gives a code to type on the phone for a phone number. It shows the connected number afterwards, and "Disconnect" unlinks it
- The WhatsApp message is written by the AI for each business, from what research learned about it, like the emails: it says an email was sent, names one thing the business does and asks whether two or three ideas may be sent. A line that lets them say no is always added. An answer with a link, a placeholder or filler is asked for again, and if the AI gives nothing the standard text goes out. A text of your own in Settings is sent to everybody instead
- The dashboard asks for no server address and no API key. Whoever runs the server sets `OPENWA_URL` and `OPENWA_API_KEY` on the backend once; a user only scans the QR code and chooses the message, the number per day and automatic sending
- A lead page has "Send WhatsApp". It asks OpenWA whether the number is on WhatsApp and sends one message. A business gets one WhatsApp message, ever, and none after it asked not to be contacted. A number that is not on WhatsApp is remembered and not asked again
- "Send automatically after the first email" is off by default. With it on, a job sends at most one message every ten minutes, in the sending hours, up to the number per day in Settings (10 by default, 50 at most). If the phone is no longer linked, the job fails with an alert and says to scan the QR code again

### Changed
- A number on a website counts only when its groups are separated, as in (512) 555-0142. Ten digits in a row were taken for a phone number before and were often an order number

### Note
- OpenWA sends from a normal WhatsApp account, not through the official WhatsApp Business API. WhatsApp can restrict or ban a number that writes to people who did not ask for it. Use a separate number, not your main one

## 2026-12-30 - Chooses where to search by itself

### Added
- Settings > Leads has "Choose new locations and types of business by itself", for AI web search. When a day's search finds fewer new businesses than the daily email limit, the AI adds two locations and one type of business to the search lists. It is shown what each place and kind of business brought so far (found, reachable by email, answered with interest) and chooses similar ones in the same country
- With it on, a search takes five locations and the next search the next five, so a growing list does not make every search longer. The lists stop growing at 40 locations and 20 types of business
- A target list that is in use gets the new entries too, so the new leads still qualify. Each addition is in the Activity Log as "search widened"

## 2026-12-30 - Follow-ups that ask for less each time

### Changed
- Follow-ups were written with a weaker instruction than the first email and came out as filler: "I hope this message finds you well", "Here's a new reason:", praise for the reader. They now get the same rules as the first email and know the reader's industry
- Each email in the sequence asks for less than the one before. The first and the day 3 email offer two or three ideas by email, the day 7 email offers only the one change to make first and a reply with the single word "yes", and the last email asks nothing
- No email asks for a call, a meeting or a click. The text comes in short paragraphs with the question in a paragraph of its own
- A draft with follow-up filler ("just following up", "touch base", "a new reason") is written again

## 2026-12-29 - Sends every hour

### Changed
- Emails go out in a round every hour of the sending hours, not in three rounds a day. With three rounds, once a round's share was out nothing more was sent for up to three hours. With 9:00 to 18:00 and 45 a day, that is now 5 an hour. An hour that was missed is caught up in the next one

### Fixed
- In automatic mode some drafts still waited for approval. The AI ended them with "Best, [Your Name]" on the same line as the text, and only a sign-off on a line of its own was removed. Both are removed now, so these drafts go out without anyone approving them

### Changed (settings)
- The number of rounds in Settings > Sending is empty by default, which means every hour. A stored 3, the old default, is removed on upgrade; any other number stays

## 2026-12-28 - Runs every day on its own

### Fixed
- Nothing ran unless n8n called in. With n8n stopped, a workflow not activated, or the backend not reachable from n8n, no leads were searched, nothing was sent and no reply was read, and nothing said so. The backend now starts its own jobs: lead search at 6:00 and the daily report at 9:00 in the sending time zone, replies every 5 minutes, sending every 10, new leads every 15, follow-ups hourly
- After a restart or downtime, a missed lead search or report still runs the same day, and a failed one is tried again after an hour
- A job that keeps failing sends one alert, not one every few minutes
- Records of failed runs were never cleaned up and grew without limit

### Changed
- n8n is optional. `SCHEDULER=off` hands the schedule back to it

## 2026-12-25 - More replies

### Changed
- The day's emails go out in three rounds spread over the sending hours instead of all at once when they open. With 9:00 to 18:00 and 30 a day, that is 10 at 9:00, 10 at 12:00 and 10 at 15:00. The number of rounds is in Settings > Sending
- Nothing is sent on 24 to 26 December, 31 December and 1 January. Waiting emails go out on the next sending day
- The daily limit counts days in the sending time zone, not the server's
- First emails are shorter (50 to 90 words), speak to the reader as "you", have a plain subject, and end with one yes-or-no question: may we send two or three ideas for the website
- Each follow-up takes a different angle: a new reason, then another service, then a short last note
- A company name is no longer required. Without one, emails are written as one freelancer ("I"), and the dashboard stops asking for it
- A draft that talks about the reader as "they", says no problems were found, or has an advert-style subject is written again

## 2026-12-25 - Test and fix pass

### Fixed
- The Approve button on the Campaigns page skipped the placeholder check, so a draft with "[Your Company]" could still be approved there
- An email edited after approval is checked again before it is sent. If it now has a placeholder, or no subject or text, it goes back to the Approval Queue instead of out
- An email can no longer be saved without a subject or text
- When one mail domain (such as gmail.com) reached its hourly limit, its waiting emails could hold up everything behind them. The send queue now skips that domain and carries on
- An email caught mid-delivery by a restart stayed "sending" forever. After 30 minutes it is marked failed with a note to check whether it arrived, you get an alert, and it can be queued again from Campaigns
- Wrongly typed input caused server errors in a few places (lead sort order, contact email, stored replies, admin alerts from n8n). It is now refused with a clear message
- Saving a lead with an invalid website value silently removed its website, and a lead could be renamed to nothing
- A meeting could be created with a link that is not a web address
- Lists asked for with a page size of 0 reported a broken page count
- Cancelling a campaign while its email was going out had no lasting effect: the campaign went back to "sent" and its follow-ups were scheduled anyway
- Two requests at the same moment could write two first emails to the same person when the AI was slow, and could store the same reply twice. Existing duplicate replies are removed by the upgrade
- Correcting a contact's email address did not change emails that were already drafted or approved for the old address
- An email added by hand with an invalid recipient was accepted and failed only when sent
- Meetings showed the time in your time zone but labelled it with the client's
- Leads could not be filtered by "Unsubscribed"
- `scripts/setup.sh` accepted Node 18, which cannot run the backend

## 2026-12-24 - First live deployment

### Added
- AI lead search takes the business categories in turn, one per location and run, so that none is left out
- WhatsApp alerts through Twilio for meetings and urgent problems (Settings > Connections)
- Fully automatic mode: one button that finds leads, writes, approves, sends and follows up without asking
- Leads: import from CSV or Excel (.xlsx) with column matching, preview, contacts and a list of problem rows, and export to CSV
- AI lead search: finds businesses and their email addresses on the web for the locations and business types in Settings > Leads. Works with Google Gemini, OpenAI, Anthropic Claude, Perplexity and OpenRouter, with a choice of model. An address counts only if it is really on the page the AI names
- The same platform can write the emails and read the replies instead of Ollama
- Settings > Connections: enter and test the SMTP and IMAP servers, alert addresses, AI keys and models in the dashboard. Passwords and keys are stored encrypted and never sent back to the browser

### Fixed
- A draft that still contains a placeholder such as "[Your Company]" can no longer be approved, not even by hand. The Approval Queue says what to edit, and automatic mode lists a missing company name under "Still needed"
- Bounces and out-of-office answers were counted as replies, which made the reply rate look higher than it was
- Disabled grey and red buttons looked clickable
- Overlong email subjects are shortened
- On a slow server the lead pipeline could outlast the time n8n waits and be reported as failed
- Meeting alerts now show the time the client asked for
- Emails claimed website problems the AI model had only guessed. They now mention only problems the system measured
- Street names and page text such as "Belmont Ave" were saved as contact names
- Small AI models left out fields, such as the body of an email. Ollama now enforces the exact answer format, and an unusable email is retried once
- Drafts contained "[Our Company Name]": the model is now told the name from Settings > Company
- Drafts were signed twice, once with "[Your Name]"
- Weekdays in meeting requests were turned into the wrong date
- The n8n workflows read their secret from environment variables, which current n8n versions block. They now use a Header Auth credential, so n8n needs no new variables and no restart

## 2026-12-23 - Working pipeline (Session 2)

### Fixed
- Fresh Docker Compose installs could not be logged into: the seeded admin password hash matched no password. Affected databases are repaired on startup
- The dashboard container proxied to a host name missing from docker-compose.yml
- The n8n workflows used GET instead of POST and relied on endpoints and columns that did not exist
- Nothing sent approved emails or scheduled follow-ups
- Out-of-office replies ended a sequence; opt-outs found in replies were not enforced
- Cancelled campaigns kept their approved email
- Sending limits saved in Settings were ignored
- Only one lead could be saved without a website, and leads with sent email could not be deleted
- Encoded replies were stored undecoded, and replies already read in a mail client were missed
- Dashboard: a wrong password showed "Session expired", the menu could not be reopened on desktop, load errors were hidden

### Added
- `services/pipeline.js`: all pipeline rules in one place, used by the dashboard and n8n
- Dashboard: lead page, email editing, sending, inbox check, meeting confirmation, notifications, working settings, live workflow status
- Lead discovery through OpenStreetMap, replacing a Google scraper that returned nothing
- Bounce detection, threaded follow-ups, opt-out line, working hours
- Automatic database migrations and an automated test suite

### Security
- The login page no longer shows default credentials. Production never falls back to a known password, JWT secret or webhook secret
- All dependencies with known vulnerabilities were updated or replaced (`npm audit` is clean). `cheerio` gave way to `htmlparser2`
- A malicious lead website can no longer freeze the backend with extreme nesting or very long words
- Login attempts are limited, viewers are read-only, and lead websites cannot point at internal addresses


## 2026-12-17 - Initial Build (Session 1)

### Phase 1 - Project Audit
- Inspected dev environment: Node 22, npm 10, git 2.45
- Identified: no Docker, no PostgreSQL, no Ollama locally

### Phase 2 - Project Foundation
- Git repo initialized with .gitignore
- Created .env.example with 35+ configuration variables
- Docker Compose with PostgreSQL, Backend, Dashboard services
- Created PROJECT_STATUS.md, TASKS.md, CHANGELOG.md, DECISIONS.md, BLOCKERS.md, TEST_REPORT.md

### Phase 3 - Database
- PostgreSQL schema: 17 tables (users, leads, contacts, research, research_evidence, email_campaigns, email_messages, follow_up_schedules, replies, meetings, notifications, email_suppressions, workflow_executions, activity_logs, settings, integrations, email_send_log)
- UUID primary keys, foreign keys, indexes, unique constraints
- Updated_at triggers on 9 tables
- Default settings with follow-up intervals, rate limits, notification preferences
- Seed data with admin user and 3 test leads
- Migration system (schema_migrations table)
- db-init.js utility for one-command database setup

### Phase 4 - Backend (Express.js API)
- 16 route modules: auth, leads, contacts, research, campaigns, messages, replies, meetings, followups, verifications, analytics, settings, notifications, integrations, activity, webhooks
- 5 services: Ollama AI, email verifier, SMTP sender, IMAP reader, web scraper
- Notification service with dual-email support
- JWT authentication with bcrypt password hashing
- Webhook authentication for n8n integration
- Security: Helmet, CORS, rate limiting, parameterized SQL queries
- Health endpoint returning system status
- Backend starts successfully (verified)

### Phase 5 - Frontend (React Dashboard)
- 13 pages: Dashboard, Leads, Contacts, Research, Campaigns, Approval, Follow-ups, Replies, Meetings, Analytics, Activity, Workflows, Settings
- Responsive layout with sidebar navigation
- Dark mode toggle
- Stats cards, bar charts, pie charts, line charts (Recharts)
- Search, filters, pagination on data tables
- Login page with JWT authentication
- Settings page with integration testing (SMTP, IMAP, Ollama)
- Dashboard builds successfully (verified, 777KB bundle)

### Phase 6 - Local AI
- 7 prompt templates: cold-email, follow-up-1/2/3, reply-analysis, meeting-detection, research-summary
- 2 Ollama modelfiles: sales-email, research-summary
- OllamaService with 5 AI methods

### Phases 7-12 - Business Logic
- Lead discovery engine with web scraping, robots.txt respect
- Email discovery from contact/about pages
- 7-step email verification (syntax, domain, MX, disposable, role-based, free provider, confidence)
- Campaign approval workflow (manual by default, auto-send configurable)
- Follow-up scheduling with suppression rules
- IMAP reply detection with campaign matching
- Reply classification (11 categories) via AI
- Meeting detection and extraction via AI
- Dual-email admin notifications

### Phase 13 - n8n Workflows
- 17 importable workflow JSON files, all validated
- Workflows: Lead Discovery, Qualification, Business Research, Email Discovery, Verification, AI Email Generation, Approval, SMTP Sending, Follow-up Scheduler, IMAP Reply Detection, Reply Classification, Meeting Detection, Meeting Confirmation, Admin Notifications, CRM Sync, Error Monitoring, Daily Report
- WORKFLOW_SETUP.md with credential and import instructions

### Phase 15 - Security
- Helmet security headers
- CORS restricted to configured origins
- API rate limiting (100 req/15min)
- JWT token authentication
- bcrypt password hashing (12 rounds)
- Webhook secret authentication
- Parameterized SQL (no SQL injection)
- Input validation with validator.js
- Email suppression list enforcement
- Duplicate send prevention

### Phase 16 - Deployment
- Docker Compose for production
- Backend Dockerfile (Node 22 Alpine)
- Dashboard Dockerfile (multi-stage build with nginx)
- Nginx config with API proxy and SPA routing
- Backup script with 30-day rotation

### Statistics
- Total files created: 106
- Backend routes: 16 modules
- Frontend pages: 13
- Database tables: 17
- n8n workflows: 17
- AI prompt templates: 7
- Scripts: 3
