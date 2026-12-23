import type {
  RemediationItem, ActivityEntry, AppNotification, BranchInfo,
  RepoCommit, HelpArticle, Severity, Vulnerability,
} from './types';
import { vulnerabilities, scans as allScans } from './mock';

export const remediations: RemediationItem[] = [
  {
    id: 'rem-1', vulnerabilityId: 'v1', title: 'SQL Injection in user query builder', severity: 'critical',
    repo: 'payment-service', file: 'src/db/queries.ts', line: 142, cve: 'CVE-2024-1234', cwe: 'CWE-89',
    effort: 'Quick fix', status: 'unresolved',
    suggestedFix: 'Replace string concatenation with parameterized queries so user input is never parsed as SQL.',
    steps: [
      { id: 'r1s1', order: 1, instruction: 'Locate the dynamic query construction in the affected file.', code: 'db.query(`SELECT * FROM users WHERE id = ${userId}`)' },
      { id: 'r1s2', order: 2, instruction: 'Switch to a prepared statement with bound parameters.', code: 'db.query("SELECT * FROM users WHERE id = $1", [userId])' },
      { id: 'r1s3', order: 3, instruction: 'Add a regression test that attempts injection through the API.' },
      { id: 'r1s4', order: 4, instruction: 'Re-run the OSEC scan and confirm the finding is marked resolved.' },
    ],
  },
  {
    id: 'rem-2', vulnerabilityId: 'v2', title: 'Reflected XSS in search results page', severity: 'critical',
    repo: 'web-dashboard', file: 'pages/search.tsx', line: 63, cve: 'CVE-2024-2210', cwe: 'CWE-79',
    effort: 'Quick fix', status: 'in-progress',
    suggestedFix: 'Render the search term as text content instead of injecting it into HTML.',
    steps: [
      { id: 'r2s1', order: 1, instruction: 'Remove the dangerouslySetInnerHTML usage on the results heading.', code: '<div dangerouslySetInnerHTML={{ __html: term }} />' },
      { id: 'r2s2', order: 2, instruction: 'Render the term as plain text children instead.', code: '<div>{term}</div>' },
      { id: 'r2s3', order: 3, instruction: 'Add a Content-Security-Policy header as defense in depth.' },
    ],
  },
  {
    id: 'rem-3', vulnerabilityId: 'v3', title: 'Hardcoded API credentials in config', severity: 'critical',
    repo: 'legacy-billing', file: 'config/prod.env', line: 8, cve: '—', cwe: 'CWE-798',
    effort: 'Moderate', status: 'unresolved',
    suggestedFix: 'Revoke the exposed credentials and move secret loading to the runtime environment.',
    steps: [
      { id: 'r3s1', order: 1, instruction: 'Rotate the exposed API keys in the provider dashboard immediately.' },
      { id: 'r3s2', order: 2, instruction: 'Remove the secrets from the repository file.', code: 'API_KEY=sk-live-4f9a...  ← delete this line' },
      { id: 'r3s3', order: 3, instruction: 'Load the key from a secrets manager at startup instead.', code: 'const apiKey = process.env.BILLING_API_KEY' },
      { id: 'r3s4', order: 4, instruction: 'Add the file pattern to .gitignore and enable OSEC secrets detection.' },
    ],
  },
  {
    id: 'rem-4', vulnerabilityId: 'v5', title: 'TLS certificate verification disabled', severity: 'high',
    repo: 'payment-service', file: 'client/http.go', line: 77, cve: '—', cwe: 'CWE-295',
    effort: 'Quick fix', status: 'unresolved',
    suggestedFix: 'Re-enable certificate chain validation on the outbound HTTP client.',
    steps: [
      { id: 'r4s1', order: 1, instruction: 'Remove the InsecureSkipVerify flag from the TLS config.', code: 'tlsConfig := &tls.Config{InsecureSkipVerify: true}  ← remove' },
      { id: 'r4s2', order: 2, instruction: 'Use the system certificate pool or pin the expected CA bundle.', code: 'tlsConfig.RootCAs = certPool' },
      { id: 'r4s3', order: 3, instruction: 'Verify outbound calls succeed in the staging environment.' },
    ],
  },
  {
    id: 'rem-5', vulnerabilityId: 'v7', title: 'Missing rate limit on login endpoint', severity: 'medium',
    repo: 'auth-service', file: 'views/login.py', line: 34, cve: '—', cwe: 'CWE-307',
    effort: 'Moderate', status: 'in-progress',
    suggestedFix: 'Add per-account and per-IP throttling with exponential backoff.',
    steps: [
      { id: 'r5s1', order: 1, instruction: 'Wrap the login view with a rate-limiting decorator.', code: '@ratelimit(key="ip", rate="5/m", method="POST")' },
      { id: 'r5s2', order: 2, instruction: 'Return HTTP 429 with a Retry-After header when throttled.' },
      { id: 'r5s3', order: 3, instruction: 'Monitor failed-login metrics to tune the threshold.' },
    ],
  },
  {
    id: 'rem-6', vulnerabilityId: 'v8', title: 'Weak cipher suite negotiated', severity: 'medium',
    repo: 'api-gateway', file: 'config/tls.yaml', line: 19, cve: 'CVE-2024-5502', cwe: 'CWE-16',
    effort: 'Quick fix', status: 'resolved',
    suggestedFix: 'Restrict the TLS cipher list to modern AEAD suites.',
    steps: [
      { id: 'r6s1', order: 1, instruction: 'Replace the legacy cipher list with an AEAD-only configuration.', code: 'ciphers: ["TLS_AES_128_GCM_SHA256", "TLS_CHACHA20_POLY1305_SHA256"]' },
      { id: 'r6s2', order: 2, instruction: 'Enforce TLS 1.2 as the minimum protocol version.' },
    ],
  },
  {
    id: 'rem-7', vulnerabilityId: 'v6', title: 'Path traversal in file download endpoint', severity: 'high',
    repo: 'api-gateway', file: 'routes/files.ts', line: 51, cve: 'CVE-2024-4401', cwe: 'CWE-22',
    effort: 'Moderate', status: 'resolved',
    suggestedFix: 'Canonicalize the resolved path and reject any result outside the allowed root.',
    steps: [
      { id: 'r7s1', order: 1, instruction: 'Resolve the requested path against the storage root.' },
      { id: 'r7s2', order: 2, instruction: 'Reject requests whose canonical path escapes the root directory.' },
      { id: 'r7s3', order: 3, instruction: 'Confirmed fixed in scan SCN-9040 — finding auto-closed.' },
    ],
  },
];

export const activityLog: ActivityEntry[] = [
  { id: 'al1', actor: 'Ava Martinez', initials: 'AM', action: 'completed a security scan on', type: 'scan', target: 'payment-service@main', time: '18 min ago' },
  { id: 'al2', actor: 'System', initials: 'OS', action: 'detected a critical vulnerability in', type: 'vulnerability', target: 'payment-service', time: '22 min ago' },
  { id: 'al3', actor: 'Daniel Kim', initials: 'DK', action: 'connected a new repository', type: 'repository', target: 'infra-terraform', time: '1 hr ago' },
  { id: 'al4', actor: 'Ava Martinez', initials: 'AM', action: 'enabled policy', type: 'policy', target: 'Secrets Detection', time: '2 hr ago' },
  { id: 'al5', actor: 'Daniel Kim', initials: 'DK', action: 'downloaded report', type: 'report', target: 'August Monthly Summary (PDF)', time: '3 hr ago' },
  { id: 'al6', actor: 'Priya Nair', initials: 'PN', action: 'invited a new team member', type: 'team', target: 'lena@osec.dev (Developer)', time: '5 hr ago' },
  { id: 'al7', actor: 'Ava Martinez', initials: 'AM', action: 'disconnected integration', type: 'integration', target: 'GitHub Actions', time: 'Yesterday' },
  { id: 'al8', actor: 'System', initials: 'OS', action: 'auto-resolved finding after clean re-scan of', type: 'vulnerability', target: 'api-gateway', time: 'Yesterday' },
  { id: 'al9', actor: 'Daniel Kim', initials: 'DK', action: 'changed branch scan scope on', type: 'repository', target: 'web-dashboard (develop)', time: 'Yesterday' },
  { id: 'al10', actor: 'Ava Martinez', initials: 'AM', action: 'raised severity threshold on policy', type: 'policy', target: 'High Severity Limit (max 3)', time: '2 days ago' },
  { id: 'al11', actor: 'Priya Nair', initials: 'PN', action: 'generated report', type: 'report', target: 'Q3 Security Audit — Full (PDF)', time: '2 days ago' },
  { id: 'al12', actor: 'System', initials: 'OS', action: 'scheduled weekly scan on', type: 'scan', target: 'all repositories', time: '3 days ago' },
];

export const seedNotifications: AppNotification[] = [
  { id: 'n1', kind: 'critical-vuln', title: 'Critical vulnerability detected', message: 'SQL injection found in payment-service at src/db/queries.ts:142.', time: '18 min ago', read: false, link: '/vulnerabilities' },
  { id: 'n2', kind: 'scan-failed', title: 'Scan failed policy gate', message: 'SCN-9041 on payment-service reported 4 critical issues — deployment blocked.', time: '22 min ago', read: false, link: '/scan-history' },
  { id: 'n3', kind: 'scan-completed', title: 'Scan completed', message: 'SCN-9040 on api-gateway passed with score 94.', time: '1 hr ago', read: false, link: '/scan-history' },
  { id: 'n4', kind: 'scan-completed', title: 'Scan completed', message: 'SCN-9039 on web-dashboard finished with warnings (score 81).', time: '5 hr ago', read: true, link: '/scan-history' },
  { id: 'n5', kind: 'critical-vuln', title: 'Critical vulnerability detected', message: 'Hardcoded secrets found in legacy-billing at config/prod.env:8.', time: '2 hr ago', read: true, link: '/vulnerabilities' },
  { id: 'n6', kind: 'scan-failed', title: 'Scan failed', message: 'SCN-9036 on legacy-billing failed after 6m 41s.', time: '3 days ago', read: true, link: '/scan-history' },
];

export const branchesByRepo: Record<string, BranchInfo[]> = {
  default: [
    { name: 'main', lastCommit: '4f2a9c1 fix: tighten query builder', updated: '2 hr ago', protected: true },
    { name: 'develop', lastCommit: 'b77c2aa feat: add webhook retries', updated: '1 day ago', protected: false },
    { name: 'staging', lastCommit: '8d1e77b chore: bump deps', updated: '4 days ago', protected: false },
  ],
};

export const recentCommits: RepoCommit[] = [
  { hash: '4f2a9c1', message: 'fix: tighten query builder against injection', author: 'Daniel Kim', date: '2025-09-14' },
  { hash: '9c3b7e2', message: 'feat: add settlement reconciliation job', author: 'Priya Nair', date: '2025-09-12' },
  { hash: '2d8f1a5', message: 'chore: upgrade payment SDK to 3.2.1', author: 'Daniel Kim', date: '2025-09-10' },
  { hash: 'e51c90b', message: 'test: cover refund edge cases', author: 'Tom Becker', date: '2025-09-08' },
];

export function getBranchesForRepo(name: string): BranchInfo[] {
  return branchesByRepo[name] ?? branchesByRepo.default;
}

export const helpArticles: HelpArticle[] = [
  {
    id: 'h1', title: 'Connect your first repository', category: 'Getting Started',
    summary: 'Link a GitHub repository so OSEC can scan it for security issues.',
    body: [
      'OSEC scans repositories through the OSEC GitHub App. Installing the app grants read-only access to your source code — no write permissions are requested.',
      'From the Repositories page, select Add Repository and paste the GitHub URL. Once connected, the repository is queued for its first scan automatically.',
      'You can restrict access to selected repositories during the GitHub App installation if you do not want to scan your entire organization.',
    ],
  },
  {
    id: 'h2', title: 'Running and configuring scans', category: 'Scanning',
    summary: 'Choose scan modules, branches and profiles for each scan.',
    body: [
      'Each scan can combine four modules: Static Analysis (SAST) reviews your source code, Dependency Scan (SCA) checks third-party packages, Secrets Detection looks for committed credentials, and Infrastructure as Code audits Terraform and Kubernetes files.',
      'The Quick profile runs SAST only; Standard adds dependency scanning; Deep enables every module. Choose the branch to scan on the New Scan page.',
      'A typical scan completes in two to six minutes depending on repository size. Results appear in Scan History and Vulnerabilities when finished.',
    ],
  },
  {
    id: 'h3', title: 'Understanding severity levels', category: 'Scanning',
    summary: 'How OSEC grades findings from Critical to Low.',
    body: [
      'Critical findings are exploitable vulnerabilities that expose data or functionality directly, such as SQL injection or hardcoded credentials. They should be fixed immediately.',
      'High findings significantly weaken security (disabled TLS verification, path traversal) and should be fixed within seven days. Medium findings like missing rate limits should be fixed within thirty days.',
      'Low findings are hygiene issues — outdated dependencies or missing headers — that can be scheduled alongside normal work.',
    ],
  },
  {
    id: 'h4', title: 'Enforcing policies and pipeline gates', category: 'Policies',
    summary: 'Make the pipeline fail when scans find too many issues.',
    body: [
      'Policies are the rules OSEC enforces automatically. A threshold policy fails any scan that exceeds a configured severity budget, for example zero critical findings.',
      'Gate policies block deployment until the Security Analysis stage passes. Compliance policies warn about issues like stale dependencies or low test coverage.',
      'Policies can be toggled on or off from the Policies page. Disabled policies have no effect on pipeline outcomes.',
    ],
  },
  {
    id: 'h5', title: 'Generating and exporting reports', category: 'Reports',
    summary: 'Create PDF and CSV audit reports for compliance and leadership.',
    body: [
      'The Reports page produces a quarterly audit summary, per-repository statistics and a full report history.',
      'PDF exports are designed for compliance reviews and executive summaries. CSV exports contain row-level finding data suitable for spreadsheets and further analysis.',
      'Every generated report is kept in Report History so you can retrieve past audit snapshots at any time.',
    ],
  },
  {
    id: 'h6', title: 'Connecting Slack, Docker and CI/CD', category: 'Integrations',
    summary: 'Route findings into the tools your team already uses.',
    body: [
      'Integrations connect OSEC to the rest of your toolchain. GitHub syncs repositories, Docker scans container images, and GitHub Actions runs OSEC as a workflow step.',
      'Notification integrations such as Slack and Email deliver critical alerts where your team will actually see them, and Jira can create tickets for confirmed findings automatically.',
      'Each integration keeps its configuration when disconnected, so reconnecting later restores your previous setup.',
    ],
  },
];

export const faqs: { q: string; a: string }[] = [
  { q: 'Does OSEC store my source code?', a: 'No. Repositories are cloned into an isolated scanning environment, analyzed, and then discarded. Only the resulting findings and metadata are retained.' },
  { q: 'Can I scan private repositories?', a: 'Yes. The OSEC GitHub App requests read access to the repositories you select during installation, including private ones.' },
  { q: 'What happens when a scan fails a policy?', a: 'The pipeline run is marked failed and any deployment gate attached to that policy stays closed until a clean scan passes.' },
  { q: 'How do I ignore a finding that is not relevant?', a: 'Open the finding from the Vulnerabilities page and choose Ignore. Ignored findings are excluded from policy calculations but remain visible for audit.' },
  { q: 'Who can change security policies?', a: 'Only members with the Admin role can create, edit or disable policies. Developers can run scans and triage findings; Viewers have read-only access.' },
  { q: 'How often are scans run automatically?', a: 'Scheduled scans run weekly across all connected repositories by default. Push-triggered scans run whenever your CI pipeline invokes OSEC.' },
];

export function getScanFindings(scanId: string): { affectedFiles: { file: string; line: number; finding: string; severity: Severity }[]; relatedVulns: Vulnerability[] } {
  const scan = allScans.find((s) => s.id === scanId);
  const remFor = (id: string) => remediations.find((r) => r.vulnerabilityId === id);
  const vulns = scan
    ? vulnerabilities.filter((v) => {
        const r = remFor(v.id);
        return r && r.repo === scan.repo;
      })
    : [];
  return {
    affectedFiles: vulns.map((v) => ({ file: v.file, line: v.line, finding: v.title, severity: v.severity })),
    relatedVulns: vulns,
  };
}
