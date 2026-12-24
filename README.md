<div align="center">

<img src="docs/logo.svg" alt="RepoKavach logo" width="110">

# RepoKavach

**Armour for your repositories**

</div>

RepoKavach is a self-hosted DevSecOps web app. Connect a public GitHub repository, and RepoKavach scans it with four open source security tools, removes duplicate results, scores the risk, checks it against your policies and explains how to fix each problem. "Kavach" is Hindi for armour or shield.

![Dashboard](docs/screenshots/overview.png)

## Contents

- [Features](#features)
- [Architecture](#architecture)
- [Tech stack](#tech-stack)
- [Getting started](#getting-started)
- [Configuration](#configuration)
- [Commands](#commands)
- [Project structure](#project-structure)
- [API overview](#api-overview)
- [Security](#security)
- [Limitations and roadmap](#limitations-and-roadmap)

## Features

| Area | What it does |
|---|---|
| Scanning | Source code, secrets, vulnerable dependencies, and Dockerfile, Terraform and Kubernetes checks, with live progress and cancel |
| Findings | One record per problem across scans, with severity, location, CVE or CWE, fix steps, and ignore with a reason |
| Policies | Limits on critical and high findings, a no-secrets gate, and warnings for old advisories |
| Dashboard | Security score, severity breakdown, score trend and recent activity, all calculated from stored results |
| Reports | PDF and CSV reports, plus CSV export of scan history and the activity log |
| Team | Admin, Developer and Viewer roles, email invitations and separate workspaces |
| Accounts | Two-factor sign-in, recovery codes, password reset and session control |
| Alerts | In-app notifications, email, Slack and Jira |

| Vulnerabilities | Security pipeline |
|---|---|
| ![Vulnerabilities page](docs/screenshots/vulnerabilities.png) | ![Pipeline page](docs/screenshots/pipeline.png) |

## Architecture

```mermaid
flowchart LR
    User([User]) --> Web["React web app<br/>port 5180"]
    Web -->|"/api/v1"| API["Express API<br/>port 4000"]
    API <--> DB[("MongoDB<br/>data and job queue")]
    API -->|"repository details"| GitHub["GitHub"]
    Worker["Scan worker<br/>runs inside the API process"] <--> DB
    Worker -->|"starts"| Box
    subgraph Box["Docker: one container per step"]
        Git["Git download"]
        Semgrep["Semgrep"]
        Bandit["Bandit"]
        Gitleaks["Gitleaks"]
        Trivy["Trivy"]
    end
    Git --> GitHub
    API --> Mail["Email"]
    Worker --> Alerts["Email, Slack, Jira"]
```

### How a scan works

```mermaid
flowchart LR
    A["1. Repository<br/>download"] --> B["2. Source<br/>Semgrep, Bandit"]
    B --> C["3. Secrets<br/>Gitleaks"]
    C --> D["4. Dependencies<br/>Trivy"]
    D --> E["5. Container and IaC<br/>Trivy"]
    E --> F["6. Findings<br/>merge duplicates"]
    F --> G["7. Risk<br/>score and policies"]
    G --> H["8. Result"]
```

1. Starting a scan adds a job to a queue in MongoDB. The worker runs one job at a time.
2. The selected scanners run one after another, each in its own container. Stages you did not select are skipped.
3. Each finding gets a stable fingerprint, so it is recognised in later scans even when lines move. Findings that disappear are closed automatically.
4. The downloaded code is deleted when the scan ends.

**Score:** 100 minus 25 per critical, 10 per high, 3 per medium and 1 per low finding, with a minimum of 0.

**Results:** `Passed`, `Warning` (only a compliance policy is not met), `Failed` (a blocking policy is not met) or `Error`. If any selected scanner cannot finish, the result is `Error` and there is no score.

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | React 18, TypeScript, Vite, Tailwind CSS, React Router, Recharts, Framer Motion |
| Backend | Node.js, Express 5, TypeScript, Mongoose, Zod, Pino, PDFKit |
| Database | MongoDB 8 |
| Scanners | Semgrep, Bandit, Gitleaks, Trivy |
| Isolation | Docker |
| Tests | Vitest, Supertest, Playwright |

## Getting started

You need [Node.js](https://nodejs.org) 22, [Git](https://git-scm.com) and [Docker Desktop](https://www.docker.com/products/docker-desktop/), with about 8 GB of free disk space. RepoKavach is developed and tested on Windows 11. Run the commands in Git Bash.

**1. Download and install**

```bash
git clone https://github.com/suchitanigam2302/OSEC.git
cd OSEC
npm install
npm install --prefix backend
```

**2. Prepare the scanners**

```bash
docker build -t osec-scanners:1 backend/scanner
mkdir -p ../osec-tools/rules
curl -fL -o ../osec-tools/rules/default.yaml https://semgrep.dev/c/p/default
```

**3. Create your settings**

```bash
cp .env.example .env
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Run the second command three times and fill in `.env`:

- `JWT_ACCESS_SECRET` and `ENCRYPTION_KEY`: a different value for each.
- `MONGO_PASSWORD`: the third value. Put the same value in place of `PASSWORD` in `MONGO_URI`.
- `SCANNER_DIR`: the full path of the `osec-tools` folder, such as `C:/projects/osec-tools`.

**4. Start the database and test inbox**

```bash
docker compose up -d
```

**5. Start RepoKavach, using two terminals**

```bash
npm run dev --prefix backend   # terminal 1: API and scan worker
npm run dev                    # terminal 2: web app
```

Open http://localhost:5180, create a workspace and start a scan from **New Scan**. The first dependency scan downloads the vulnerability database, so it takes longer. Emails sent by RepoKavach appear at http://localhost:8025.

## Configuration

Settings are read from `.env`. Never commit this file.

| Setting | Purpose |
|---|---|
| `HOST`, `PORT` | Address of the API. The default, `127.0.0.1:4000`, accepts connections from this computer only |
| `APP_URL` | Address of the web app, used in email links |
| `MONGO_URI`, `MONGO_PASSWORD` | Database connection, and the password Docker Compose sets up |
| `JWT_ACCESS_SECRET` | Signs access tokens |
| `ENCRYPTION_KEY` | Encrypts two-factor and integration secrets. Changing it makes the stored ones unreadable |
| `SCANNER_DIR` | Folder with the Semgrep rules and temporary downloads. Empty: scans stay queued |
| `SCANNER_IMAGE` | Image the scanners run in. Empty: they run directly on the computer, which is less safe |
| `SMTP_URL`, `MAIL_FROM` | Outgoing email. With `SMTP_URL` empty, emails are printed in the backend terminal |

## Commands

| Command | Where | Purpose |
|---|---|---|
| `npm run dev` | root, `backend/` | Start with automatic reload |
| `npm run build` | root, `backend/` | Production build |
| `npm run typecheck` | root, `backend/` | Check types |
| `npm run lint` | root | Check code style |
| `npm test` | `backend/` | API, scan and security tests. The first run downloads MongoDB (about 740 MB) |
| `npm run db:local` | `backend/` | Run MongoDB without Docker, with `MONGO_URI=mongodb://127.0.0.1:27017/osec` |
| `docker compose up -d` | root | Start MongoDB and the test inbox |
| `docker compose down` | root | Stop them and keep the data |

Browser tests need the app running and Google Chrome installed:

| Command | Purpose |
|---|---|
| `node e2e/demo.mjs` | Guided tour of every page with a real scan. Add `--check` to run it hidden |
| `node e2e/actions.mjs` | Tests scans, exports, policies and other actions |
| `node e2e/auth.mjs http://localhost:8025 <screenshot folder>` | Tests sign-in, two-factor and invitations |
| `node e2e/database.mjs` | Shows the app next to its live database records. Run the tour first, with the database started by `db:local` |

## Project structure

```text
OSEC/
├── src/                  Web app
│   ├── components/       Shared interface parts
│   ├── context/          Signed-in user, repositories, notifications
│   ├── lib/              API client and helpers
│   └── pages/            One folder per page
├── backend/
│   ├── src/
│   │   ├── routes/       API endpoints
│   │   ├── middleware/   Sign-in, roles, rate limits, errors
│   │   ├── models/       Database schemas
│   │   ├── services/     Accounts, GitHub, policies, reports, alerts
│   │   ├── scanners/     Runs the tools and reads their results
│   │   └── jobs/         Scan queue and worker
│   ├── scanner/          Dockerfile for the scanner image
│   ├── scripts/          Local database and scanner setup
│   └── tests/
├── e2e/                  Browser tests and demonstrations
└── docker-compose.yml    MongoDB and test inbox
```

## API overview

All endpoints start with `/api/v1`. Apart from the health check and sign-in endpoints, they need an access token and return only data from the user's own workspace.

| Path | Purpose | Who can make changes |
|---|---|---|
| `/health` | Health check | |
| `/auth` | Register, sign in, refresh, password reset, accept invitations | Everyone |
| `/me` | Profile, preferences, password, two-factor | The signed-in user |
| `/repositories` | Validate, connect, view and remove repositories | Admin, Developer |
| `/scans` | Start, follow, cancel and export scans | Admin, Developer |
| `/findings` | Search and update findings | Admin, Developer |
| `/reports` | Create and download reports | Admin, Developer |
| `/policies`, `/integrations`, `/team` | Workspace administration | Admin |
| `/dashboard`, `/activity` | Figures and activity log | Read only |
| `/notifications` | In-app notifications | The signed-in user |

## Security

- **Isolated scans:** containers run without administrator rights, with a read-only system and code folder, and limits on memory, processes and time. Only the download steps have internet access. Scanned code is never run or built.
- **Accounts:** passwords are hashed with bcrypt. Access tokens last 15 minutes and are kept in memory. Refresh tokens are in HTTP-only cookies and change on every use.
- **Access:** the user's role and workspace are checked on the server for every request.
- **Secrets:** integration keys are encrypted and never sent back to the browser. The values of secrets found in scanned code are never stored.
- **Input:** requests are validated and rate limited.

To report a security problem in RepoKavach, please contact the maintainer privately instead of opening a public issue.

## Limitations and roadmap

- [ ] Private GitHub repositories
- [ ] Scheduled scans
- [ ] Starting scans from GitHub Actions
- [ ] Container image scanning
- [ ] Light theme
- [ ] The whole app in Docker with one command

Automated scanners can miss problems and report false ones. Use RepoKavach alongside code review, not instead of it.

## Acknowledgements

RepoKavach relies on [Semgrep](https://semgrep.dev), [Bandit](https://bandit.readthedocs.io), [Gitleaks](https://gitleaks.io) and [Trivy](https://trivy.dev), which have their own licenses.
