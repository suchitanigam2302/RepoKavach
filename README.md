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
| GitHub | Private repositories from members' own accounts or from organizations, with read-only access they choose on GitHub and can end at any time |
| Docker | Live state, health, use, ports and logs of the server's containers, warnings about risky settings, and vulnerability scans of images as part of the pipeline |
| Findings | One record per problem across scans, with severity, location, CVE or CWE, fix steps, and ignore with a reason |
| CI/CD workflow | Development, scanning, fixing, approval and production in a fixed order, started by GitHub pushes and pull requests |
| Vulnerability closure | Evidence for each fix, checked by a scan and approved two levels up (N+2). Required for critical and high findings |
| Policies | Limits on critical and high findings, a no-secrets gate, and warnings for old advisories |
| Dashboard | Security score, severity breakdown, score trend and recent activity, all calculated from stored results |
| Reports | PDF and CSV reports, plus CSV export of scan history and the activity log |
| Team | Admin, Developer and Viewer roles, email invitations and separate workspaces |
| Audit trail | The activity log also records sign-ins, sign-outs, password, email and two-factor changes and recovery, with IP address and outcome. Entries cannot be edited or deleted in the app, and **Check Integrity** detects changes made directly in the database |
| Outage handling | If MongoDB stops, every open page says so within seconds, requests are refused at once instead of hanging, and everything continues by itself when it is back. The server also waits for a database that is not running yet |
| Admin panel | For admins: usage and scan statistics, waiting approvals, recent activity, live health checks, and the workspace's settings in one place |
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
    D --> E["5. Container, IaC and image<br/>Trivy"]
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
git clone https://github.com/suchitanigam2302/RepoKavach.git
cd RepoKavach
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
| `TRUST_PROXY` | Number of reverse proxies in front of the API, default `0`. Set it when you use one: otherwise the activity log and the sign-in limits see the proxy's IP address. Do not set it higher than the real number, because visitors could then fake their address |
| `APP_URL` | Address of the web app, used in email links |
| `MONGO_URI`, `MONGO_PASSWORD` | Database connection, and the password Docker Compose sets up |
| `JWT_ACCESS_SECRET` | Signs access tokens |
| `ENCRYPTION_KEY` | Encrypts two-factor secrets, integration secrets and GitHub tokens. Changing it makes the stored ones unreadable |
| `SCANNER_DIR` | Folder with the Semgrep rules and temporary downloads. Empty: scans stay queued |
| `SCANNER_IMAGE` | Image the scanners run in. Empty: they run directly on the computer, which is less safe |
| `GITHUB_APP_SLUG`, `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_APP_WEBHOOK_SECRET` | The GitHub App for private repositories, see [GitHub accounts and organizations](#github-accounts-and-organizations). All five or none |
| `DOCKER_ACCESS_KEY` | Lets admins who know it connect their workspace to this server's Docker. At least 24 characters. Empty: nobody can |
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
RepoKavach/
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
| `/pipelines` | Run, follow, rescan and release pipelines. Only admins approve or reject | Admin, Developer |
| `/github` | Connect your own GitHub account, link organizations, add their repositories, share personal ones | Admin, Developer. Only admins link organizations |
| `/webhooks/github/:id`, `/webhooks/github-app` | Events of one repository, and of the GitHub App | GitHub, with a signature |
| `/findings` | Search and update findings | Admin, Developer |
| `/approvals/settings` | Approval deadlines, reminders and escalation | Admin |
| `/agent` | AI agent: conversations, authorizations and action log | Everyone, within their role |
| `/reports` | Create and download reports | Admin, Developer |
| `/policies`, `/integrations`, `/team` | Workspace administration | Admin |
| `/docker` | Status, containers, images and container logs. Needs the Docker access key | Admin, read only |
| `/dashboard`, `/activity` | Figures and activity log. Security events and `/activity/verify` are for admins | Read only |
| `/admin/overview`, `/admin/health` | Admin panel: workspace usage and live health checks. Only admins can read them | Read only |
| `/notifications` | In-app notifications | The signed-in user |

## CI/CD security workflow

Every change goes through **Development → Security Scanning → Vulnerability Fixing → Approval → Production**. The server enforces the order.

1. A push, a pull request or **Run Pipeline** opens one pipeline per branch. A new commit continues the open pipeline and starts again at scanning.
2. All four scanners check that exact commit, and the Docker image if one is linked to the repository. If one cannot finish, the pipeline is blocked.
3. A blocking policy that is not met stops the pipeline at Vulnerability Fixing, with the reason.
4. Every critical or high finding of the change needs approved closure evidence, as described below.
5. An admin approves the commit. Policies are checked again on approval and on release.
6. Production records that the commit is cleared for release. RepoKavach does not deploy your software.

### Vulnerability closure and N+2 approval

A finding moves through **Open → In Progress → Pending Approval → Approved** or **Rejected**. In the Remediation Center, a developer submits a description, the commit with the fix and supporting details. It can be approved once a finished scan of that commit no longer finds the problem. A rejected fix returns to the developer with a comment.

The approver is the submitter's manager's manager (N+2) or anyone above. Set **Reports To** on the Team page. If the reporting line is shorter, another admin decides. Nobody can approve their own fix, so a workspace needs at least two people. Ignoring a critical or high finding needs the same approval. Medium and low findings close by themselves when a scan no longer finds them.

### Approval deadlines, reminders and escalation

Closure evidence and pipelines that wait for approval have a deadline. Admins set the hours in **Settings → Approvals**. By default a critical fix has 24 hours, a high one 48, others 72 and a pipeline 24. Hours count around the clock.

- Approvers are reminded every 12 hours, in the app and by email. Each person can turn the emails off.
- After the deadline, the approvers and the submitter get an overdue notice. Slack and the shared email address get one too, if connected.
- An overdue fix is escalated to the next manager above the N+2, one level every 24 hours, and finally to the admins outside the reporting line. Those admins can decide only after it has reached them. An overdue pipeline goes to the admins who have no other admin above them. If nobody is higher, it stays overdue and the reminders continue.
- Every reminder is stored and shown with the finding or the pipeline.

The API process sends reminders, checking once a minute between scans. After downtime it sends one message instead of all that were missed.

### AI DevSecOps agent

The **AI Agent** page takes tasks in plain language, such as "scan the shop repository" or "why is PL-3 blocked?". It uses the [Gemini Interactions API](https://aistudio.google.com/docs/function-calling) with function calling.

To turn it on, set `GEMINI_API_KEY` in `.env` and restart the API. `GEMINI_MODEL` chooses the model.

- **Permissions:** each tool calls RepoKavach's own API with the user's session. Roles, validation and workflow rules are the same as in the app.
- **Authorization:** cancelling a scan, running or rescanning a pipeline, assigning a vulnerability and creating a remediation task wait until the user authorizes them. Reading, starting a scan and generating a report do not.
- **Not possible:** approving, rejecting or releasing pipelines, deciding on closure evidence, and closing or ignoring vulnerabilities.
- **Records:** conversations are private to each user. The action log stays after a conversation is deleted, and admins see the log of the whole workspace.
- **Data:** messages, and details of scans, vulnerabilities, pipelines, reports and team members' names and roles, are sent to Google. Source code, email addresses and tokens are not. RepoKavach asks Google not to store the conversation, but on the free tier Google may use the content to improve its products.

### Docker and image scanning

1. Generate a key with the command from the setup steps, set it as `DOCKER_ACCESS_KEY` in `.env` and restart the API.
2. An admin opens **Admin Panel → Integrations → Docker** and enters the key. The card shows whether Docker answers.
3. **Admin Panel → Docker** lists containers and images, shows logs and explains risky settings, such as privileged mode, a mounted Docker socket, host namespaces, root users, secrets in environment variables and ports open to other computers.
4. To scan an image, open its repository and choose **Link Image**. **Container Image** can then be selected for scans, and every pipeline of that repository requires it.

- **Access:** all workspaces share one server, and its Docker shows everything that runs there. Only workspaces that hold the key can see it. Changing the key ends the access of all of them.
- **Read-only:** RepoKavach never starts, stops or changes your containers and images, and there is no setting for a remote Docker address.
- **Logs:** values that look like secrets are hidden, but a program can print them in a form that is not recognised. The activity log records who opened which log.
- **What is scanned:** the image that the linked name means on the server at that moment, up to 3 GB. Build it before you push. If it has the label `org.opencontainers.image.revision`, the scan says whether it was built from the scanned commit. Trivy reads a copy and never starts the image. Java archives (`.jar`, `.war`) are not checked.
- **Errors:** if Docker, the key or the image is not available, the scan ends as `Error`, and the pipeline is blocked.

### GitHub accounts and organizations

Public repositories can be added by link without any setup. For private ones, the person who runs the server creates one GitHub App. It serves both personal accounts and organizations.

**Create the app**

1. Open [this prepared form](https://github.com/settings/apps/new?url=http://localhost:5180&callback_urls[]=http://localhost:5180/github/callback&setup_url=http://localhost:5180/integrations/github&setup_on_update=true&public=true&webhook_active=false&contents=read&metadata=read&pull_requests=read&members=read) and choose a name. If `APP_URL` is not `http://localhost:5180`, change the addresses. Check that these permissions are set, all read-only: **Contents**, **Metadata** and **Pull requests** for repositories, and **Members** for organizations.
2. Choose **Any account** under "Where can this GitHub App be installed?". Leave the expiration of user tokens turned on.
3. On the page of the new app, copy the client ID, generate a client secret and a private key, and fill in the `GITHUB_APP_` settings in `.env`. `.env.example` explains each one. Restart the API.
4. For automatic pipelines, GitHub must be able to reach the server. Turn on **Active** under Webhook, enter `https://<your address>/api/v1/webhooks/github-app` and the value of `GITHUB_APP_WEBHOOK_SECRET`, and subscribe to **Push** and **Pull request** events. Everything else works without it.

**Use it**

- **Your own account:** open **Integrations → GitHub**, choose **Connect GitHub**, select the repositories on GitHub and add them. Developers and admins can do this, each for themselves.
- **An organization:** an owner installs the app in the organization. An admin of the workspace who owns the organization on GitHub then links it. Members add its repositories with their own GitHub account, if they have write access to them there.

**Rules**

- **Personal repositories stay private:** only the person who added one sees it, its scans and its findings. Admins see neither the repository nor whose accounts are connected, only how many. Activity entries do not name it. This protects against people in the workspace, not against whoever runs the server and its database.
- **Sharing:** the owner can share a repository with the workspace on its page. Pipelines, closure approvals, reports and tasks for others need that.
- **Tokens:** personal tokens are stored encrypted, renewed automatically and never sent to the browser. For each scan, RepoKavach requests a new token that can only read that one repository, and ends it after the download. Scanners never receive it.
- **Ending access:** disconnect or unlink in RepoKavach, or change the app on GitHub. Scans then end as `Error`, and existing results stay. Removing a member ends their connection and deletes the repositories they never shared.

### Automatic start

To start pipelines automatically, open a repository and choose **Turn On** under Automatic pipelines. Repositories from the GitHub App need nothing else. For repositories added by link, add the webhook it shows on GitHub. GitHub must be able to reach the address. For a server on localhost, put a public HTTPS tunnel in front of port 4000 and use its address in place of `http://localhost:5180`.

## Security

- **Isolated scans:** containers run without administrator rights, with a read-only system and code folder, and limits on memory, processes and time. Only the download steps have internet access. Scanned code is never run or built.
- **Accounts:** passwords are hashed with bcrypt. Access tokens last 15 minutes and are kept in memory. Refresh tokens are in HTTP-only cookies and change on every use.
- **Access:** the user's role and workspace are checked on the server for every request.
- **Secrets:** integration keys are encrypted and never sent back to the browser. The values of secrets found in scanned code are never stored.
- **GitHub:** access is read-only and limited to the repositories chosen on GitHub. Tokens are encrypted, and personal repositories are hidden from everyone else, admins included, until their owner shares them.
- **Docker:** RepoKavach only uses commands that read, never through a shell, and only for workspaces with the server's access key.
- **Input:** requests are validated and rate limited.

To report a security problem in RepoKavach, please contact the maintainer privately instead of opening a public issue.

## Limitations and roadmap

- [ ] Scheduled scans
- [ ] Starting scans from GitHub Actions
- [ ] Java archives in image scans, and images from a registry
- [ ] The whole app in Docker with one command

Automated scanners can miss problems and report false ones. Use RepoKavach alongside code review, not instead of it.

## Acknowledgements

RepoKavach relies on [Semgrep](https://semgrep.dev), [Bandit](https://bandit.readthedocs.io), [Gitleaks](https://gitleaks.io) and [Trivy](https://trivy.dev), which have their own licenses.
