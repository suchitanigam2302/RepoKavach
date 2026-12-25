# Product audit and roadmap

Written on 25 December 2026. The question behind it: what stops a real team from relying on RepoKavach every day, and a real company from running it for others?

## What the audit found

The core was sound: isolated scanners, stable findings, an enforced approval workflow, separate organizations and three panels. These gaps remained, most serious first.

| # | Gap | Why it matters |
|---|---|---|
| 1 | Scans only started by hand or by a webhook that needs a public server | Developers do not open another website for every change. The check has to run where the code is built |
| 2 | Code that nobody touches was never scanned again | New vulnerabilities are published every day for old dependencies |
| 3 | Findings were ranked by severity alone | A team with 200 high findings needs to know which ones attackers use |
| 4 | Anyone could register with somebody else's email address | Alerts and invitations would go to strangers |
| 5 | No limits per organization | One customer could use up the server for all others |
| 6 | No way to take data out or to delete an account or organization | Customers ask for it before they sign, and privacy laws require it |
| 7 | No production setup, no backup, no automated tests on pull requests | It only ran on a developer's computer |

## What was built

**Phase 1: scans where the work happens**

- API keys for build servers. A key can start scans and read their results, and nothing else.
- One script for GitHub Actions and every other build server with bash. It fails the build when policies are not met, or only when the change adds critical or high findings.
- Results as SARIF, for GitHub code scanning and other tools.
- Daily and weekly scans at night, and a fair queue: one organization cannot keep the others waiting.

**Phase 2: fix first what attackers use**

- Every known vulnerability is compared with CISA's list of exploited vulnerabilities and FIRST's EPSS forecasts, twice a day.
- Exploited ones come first in every list. A new policy fails scans that contain one, and people are told when an open finding joins the list.

**Phase 3: ready for customers**

- Confirmation of email addresses, plans with limits, usage figures, and plan changes by platform admins.
- Export of all data of an organization, deletion of an organization with 7 days to change your mind, and deletion of your own account.

**Phase 4: ready to run**

- Production images, a Compose file with automatic HTTPS, and a setup script for a Linux server.
- Backup and restore scripts. Tests on every pull request.

## Not done, and why

| Item | Reason |
|---|---|
| Payments | Need an account at a payment provider. Plans and limits are in place, and platform admins set them by hand |
| Own or licensed Semgrep rules | **Required before selling scans.** The license of Semgrep's default rules does not allow offering them as a service to others. Running RepoKavach inside your own company is allowed |
| Results as comments and checks on pull requests | Needs the GitHub App with write permission. Until then the build itself fails, and SARIF shows findings on the pull request |
| Single sign-on (SAML, OIDC) and SCIM | Large companies ask for it. Needs an identity provider to test with |
| List of all dependencies (SBOM) | Trivy can make it. Worth doing once customers ask for it |
| Stronger isolation of scanners (gVisor), and a separate Trivy database for each organization | Scanners already run without network, rights or writable code. Next step for a public service with unknown customers |
| Changing `ENCRYPTION_KEY` without losing stored secrets | Needs values that name their key |
| Several servers, and databases with replicas | One server is enough for the first customers. Workers can already run on other computers |
