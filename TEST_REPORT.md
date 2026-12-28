# Test Report

Last run: 2026-12-28, Windows 11, Node 22.

## Automated (`cd backend && npm test`): 57 of 57 pass

Real PostgreSQL, HTTP API and SMTP conversation. Simulated AI model, DNS and lead website.

| File | Covers |
|---|---|
| `api.test.js` | Login and lockout, roles, lead validation and duplicates, wrongly typed input, every list endpoint, meetings, startup, upgrade of stored data and admin repair |
| `pipeline.test.js` | New lead to sent email, no double sends, placeholder checks on every approval path, interrupted sends, simultaneous requests, follow-ups, replies, out-of-office, opt-outs, bounces, limits, auto-send, discovery, reports, the built-in schedule |
| `services.test.js` | robots.txt, blocking of internal addresses, scraping, hostile web pages, email verification, MIME parsing, scoring |
| `n8n.test.js` | All 17 workflows are connected and call endpoints that exist |

## One-off checks

| Check | Result |
|---|---|
| Reading replies from a real IMAP server (GreenMail) | Passed |
| Full flow through the built dashboard in Chrome | Passed, no script errors |
| Upgrade of a database created by the previous version, in production mode | Passed |

## Not tested

- Quality of what a real Ollama model writes (Ollama is not installed here)
- Your SMTP and IMAP provider
- The Docker images and compose file (Docker is not installed here)
- The workflows inside a running n8n
- A live OpenStreetMap search
