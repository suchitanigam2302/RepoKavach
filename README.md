# OSEC

Open Source Security Evaluation and Checker. React frontend in `src/`, Express and MongoDB backend in `backend/`.

## Run locally
1. `npm install`, then `npm install` in `backend/`
2. Copy `.env.example` to `.env` and fill it in
3. Start Docker Desktop, then the test email inbox: `docker compose up -d mailpit` (read it at http://localhost:8025)
   - Database without Docker: `npm run db:local` in `backend/`, with `MONGO_URI=mongodb://127.0.0.1:27017/osec`
   - Database in Docker: `docker compose up -d mongo`, with the `MONGO_URI` from `.env.example`. Both use port 27017, so run only one.
4. Install the scanners (about 2.5 GB): `bash backend/scripts/setup-scanners.sh /e/osec-tools`, then set `SCANNER_DIR=E:/osec-tools` in `.env`. Then build the container image: `docker build -t osec-scanners:1 backend/scanner`
5. `npm run dev` in `backend/`
6. `npm run dev` in the project root, then open http://localhost:5180

With `SMTP_URL=smtp://localhost:1025`, emails arrive in the test inbox. With it empty, they are printed in the backend console.

With `SCANNER_IMAGE` set, every scanner runs in a locked container: no internet, read-only code, limited memory and time. Docker must be running, otherwise scans end as Error. With it empty, scanners run directly on the server, so scan only repositories you trust. Only public GitHub repositories work so far.

## Checks
- Frontend: `npm run typecheck`, `npm run lint`, `npm run build`
- Backend: `npm run typecheck`, `npm test` (the first run downloads MongoDB, about 740 MB)
- Guided tour with a real scan, app running: `node e2e/demo.mjs` (`--check` for a hidden run)
- OSEC next to its live database records: `node e2e/database.mjs` (after the guided tour)
- Buttons and exports in a browser, with real scans: `node e2e/actions.mjs`
- Sign-in flow in a browser: `node e2e/auth.mjs <backend log file, or http://localhost:8025> <screenshot folder>`
