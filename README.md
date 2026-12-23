# OSEC

Open Source Security Evaluation and Checker. React frontend in `src/`, Express and MongoDB backend in `backend/`.

## Run locally
1. `npm install`, then `npm install` in `backend/`
2. Copy `.env.example` to `.env` and fill it in
3. Start a database, either:
   - with Docker: `docker compose up -d`
   - without Docker: `npm run db:local` in `backend/`, with `MONGO_URI=mongodb://127.0.0.1:27017/osec`
4. `npm run dev` in `backend/`
5. `npm run dev` in the project root, then open http://localhost:5180

With `SMTP_URL` empty, emails (invites, password resets) are printed in the backend console.

## Checks
- Frontend: `npm run typecheck`, `npm run lint`, `npm run build`
- Backend: `npm run typecheck`, `npm test` (the first run downloads MongoDB, about 740 MB)
- Browser, with the app running: `node e2e/auth.mjs <backend log file> <screenshot folder>`
