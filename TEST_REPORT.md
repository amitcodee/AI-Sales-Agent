# TEST REPORT - AI Sales Agent

## Infrastructure Tests
| Test | Status | Result |
|------|--------|--------|
| Backend starts | PASSED | Runs on port 3001, handles missing DB gracefully |
| Health endpoint | PASSED | Returns {"status":"degraded"} without DB |
| Dashboard builds | PASSED | Vite build completes in ~13s |
| Dashboard dev server | PASSED | Starts on port 5173 |
| All workflow JSONs valid | PASSED | 17/17 parse successfully |

## Unit Tests (require PostgreSQL)
| Category | Passed | Failed | Skipped | Total |
|----------|--------|--------|---------|-------|
| Database | 0 | 0 | 5 | 5 |
| Backend API | 0 | 0 | 16 | 16 |
| Email Verifier | 0 | 0 | 3 | 3 |
| AI Integration | 0 | 0 | 5 | 5 |

## End-to-End Test Checklist
| Test | Status | Blocker |
|------|--------|---------|
| TEST 1: Discover sample business -> PostgreSQL | BLOCKED | Need PostgreSQL |
| TEST 2: Research website + store evidence | BLOCKED | Need PostgreSQL + Ollama |
| TEST 3: Discover public business email | BLOCKED | Need PostgreSQL |
| TEST 4: Validate email + confidence | BLOCKED | Need PostgreSQL |
| TEST 5: Generate personalised email | BLOCKED | Need PostgreSQL + Ollama |
| TEST 6: Display in approval queue | BLOCKED | Need PostgreSQL |
| TEST 7: Approve + send via SMTP | BLOCKED | Need PostgreSQL + SMTP |
| TEST 8: Schedule follow-up | BLOCKED | Need PostgreSQL |
| TEST 9: Receive test reply via IMAP | BLOCKED | Need PostgreSQL + IMAP |
| TEST 10: Stop pending follow-up | BLOCKED | Need PostgreSQL |
| TEST 11: Detect simulated meeting request | BLOCKED | Need PostgreSQL + Ollama |
| TEST 12: Notify both admin emails | BLOCKED | Need SMTP credentials |
| TEST 13: Display complete history in CRM | BLOCKED | Need PostgreSQL |
| TEST 14: Security, auth, duplicate prevention | BLOCKED | Need PostgreSQL |

## To Unblock Tests

1. **Install PostgreSQL** locally or via Docker:
   ```
   docker run -d -p 5432:5432 -e POSTGRES_PASSWORD=changeme -e POSTGRES_DB=ai_sales_agent -e POSTGRES_USER=sales_agent postgres:16-alpine
   ```

2. **Update .env** with PostgreSQL credentials

3. **Initialize database**:
   ```
   cd backend && npm run db:init
   ```

4. **Install and start Ollama**:
   ```
   # Download from https://ollama.ai
   ollama pull mistral
   ```

5. **Configure SMTP/IMAP** in .env

6. **Run backend**: `cd backend && npm run dev`

7. **Run dashboard**: `cd dashboard && npm run dev`

8. **Run tests**: All 14 end-to-end tests can then be executed manually through the dashboard and API.
