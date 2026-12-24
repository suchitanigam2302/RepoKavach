# OSEC

Open Source Security Evaluation and Checker. React frontend in `src/`, Express and MongoDB backend in `backend/`.

## Run locally
1. `npm install`, then `npm install` in `backend/`
2. Copy `.env.example` to `.env` and fill it in
3. Start a database, either:
   - with Docker: `docker compose up -d`
   - without Docker: `npm run db:local` in `backend/`, with `MONGO_URI=mongodb://127.0.0.1:27017/osec`
4. Install the scanners (about 2.5 GB): `bash backend/scripts/setup-scanners.sh /e/osec-tools`, then set `SCANNER_DIR=E:/osec-tools` in `.env`
5. `npm run dev` in `backend/`
6. `npm run dev` in the project root, then open http://localhost:5180

With `SMTP_URL` empty, emails (invites, password resets) are printed in the backend console.

Scans run directly on the server for now, not in a container. The scanners only read code, but scan only repositories you trust. Only public GitHub repositories work so far.

## Checks
- Frontend: `npm run typecheck`, `npm run lint`, `npm run build`
- Backend: `npm run typecheck`, `npm test` (the first run downloads MongoDB, about 740 MB)
- Guided tour with a real scan, app running: `node e2e/demo.mjs` (`--check` for a hidden run)
- OSEC next to its live database records: `node e2e/database.mjs` (after the guided tour)
- Buttons and exports in a browser, with real scans: `node e2e/actions.mjs`
- Sign-in flow in a browser: `node e2e/auth.mjs <backend log file> <screenshot folder>`
