# Open Items

Nothing blocks development. These need access that only the owner has:

- **Mailbox:** set `SMTP_*` and `IMAP_*`, then use Settings > Connections.
- **Ollama:** needs a server the backend can reach, with the model pulled.
- **n8n:** optional. The backend runs the schedule itself. See `n8n/WORKFLOW_SETUP.md` to use n8n instead.
- **Docker:** not available on the development machine, so images are first built on the server.
