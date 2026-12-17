# BLOCKERS - AI Sales Agent

## Active Blockers

### B-001: Docker not installed on dev machine
- Impact: Cannot run Docker Compose locally
- Workaround: Use local Node.js dev server + local/remote PostgreSQL
- Resolution: Docker Compose provided for Coolify deployment

### B-002: Ollama not running
- Impact: AI features cannot be tested locally yet
- Workaround: Build with mock/fallback mode, test when Ollama available
- Resolution: User needs to install and start Ollama

### B-003: SMTP/IMAP credentials not provided
- Impact: Cannot test email sending/receiving
- Workaround: Build with test mode, mock SMTP responses
- Resolution: User provides credentials in .env

### B-004: PostgreSQL not confirmed locally
- Impact: Need to verify if PostgreSQL is available
- Workaround: Check availability, provide Docker alternative
- Resolution: Checking in Phase 3
