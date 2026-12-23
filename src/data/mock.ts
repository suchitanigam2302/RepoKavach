import type {
  Kpi, Repo, Scan, Vulnerability, PipelineRun, Policy, Integration,
  TeamMember, SecurityAlert, ReportSummary, Severity,
} from './types';

export const kpis: Kpi[] = [
  { id: 'repos', label: 'Total Repositories', value: '24', delta: '+3 this month', deltaTrend: 'up', trend: [18, 19, 20, 20, 21, 23, 24] },
  { id: 'scans', label: 'Total Scans', value: '1,382', delta: '+12.4% vs last month', deltaTrend: 'up', trend: [80, 94, 88, 110, 122, 118, 140] },
  { id: 'critical', label: 'Critical Issues', value: '17', delta: '-8 vs last week', deltaTrend: 'down', trend: [31, 29, 28, 26, 24, 20, 17] },
  { id: 'passed', label: 'Passed Scans', value: '89.2%', delta: '+2.1% vs last month', deltaTrend: 'up', trend: [72, 75, 78, 81, 84, 87, 89] },
];

export const severityDistribution: { name: string; value: number; color: string }[] = [
  { name: 'Critical', value: 17, color: '#F87171' },
  { name: 'High', value: 42, color: '#FB923C' },
  { name: 'Medium', value: 96, color: '#FBBF24' },
  { name: 'Low', value: 134, color: '#34D399' },
];

export const scoreTrend = [
  { date: 'Jul 01', score: 68, target: 85 },
  { date: 'Jul 08', score: 71, target: 85 },
  { date: 'Jul 15', score: 69, target: 85 },
  { date: 'Jul 22', score: 74, target: 85 },
  { date: 'Aug 01', score: 78, target: 85 },
  { date: 'Aug 08', score: 82, target: 85 },
  { date: 'Aug 15', score: 86, target: 85 },
  { date: 'Aug 22', score: 84, target: 85 },
  { date: 'Sep 01', score: 88, target: 85 },
  { date: 'Sep 08', score: 91, target: 85 },
];

export const repos: Repo[] = [
  { id: 'r1', name: 'api-gateway', owner: 'osec-labs', language: 'TypeScript', branch: 'main', lastScan: '2025-09-14 09:32', score: 94, status: 'passed', openIssues: 3 },
  { id: 'r2', name: 'payment-service', owner: 'osec-labs', language: 'Go', branch: 'main', lastScan: '2025-09-14 08:11', score: 62, status: 'failed', openIssues: 11 },
  { id: 'r3', name: 'web-dashboard', owner: 'osec-labs', language: 'TypeScript', branch: 'develop', lastScan: '2025-09-13 19:45', score: 81, status: 'warning', openIssues: 7 },
  { id: 'r4', name: 'auth-service', owner: 'osec-labs', language: 'Python', branch: 'main', lastScan: '2025-09-13 14:20', score: 90, status: 'passed', openIssues: 2 },
  { id: 'r5', name: 'ml-pipeline', owner: 'osec-labs', language: 'Python', branch: 'main', lastScan: '2025-09-12 11:02', score: 77, status: 'warning', openIssues: 9 },
  { id: 'r6', name: 'mobile-backend', owner: 'osec-labs', language: 'Kotlin', branch: 'main', lastScan: '2025-09-11 16:38', score: 88, status: 'passed', openIssues: 4 },
  { id: 'r7', name: 'legacy-billing', owner: 'osec-labs', language: 'Java', branch: 'main', lastScan: '2025-08-30 10:15', score: 54, status: 'failed', openIssues: 18, archived: true },
  { id: 'r8', name: 'infra-terraform', owner: 'osec-labs', language: 'HCL', branch: 'main', lastScan: '2025-09-10 07:50', score: 92, status: 'passed', openIssues: 1 },
];

export const scans: Scan[] = [
  { id: 'SCN-9041', repo: 'payment-service', branch: 'main', date: '2025-09-14 08:11', duration: '4m 12s', status: 'failed', trigger: 'push', severityCounts: { critical: 4, high: 5, medium: 9, low: 12 }, score: 62 },
  { id: 'SCN-9040', repo: 'api-gateway', branch: 'main', date: '2025-09-14 09:32', duration: '2m 48s', status: 'passed', trigger: 'schedule', severityCounts: { critical: 0, high: 1, medium: 4, low: 8 }, score: 94 },
  { id: 'SCN-9039', repo: 'web-dashboard', branch: 'develop', date: '2025-09-13 19:45', duration: '3m 30s', status: 'warning', trigger: 'push', severityCounts: { critical: 1, high: 3, medium: 8, low: 14 }, score: 81 },
  { id: 'SCN-9038', repo: 'auth-service', branch: 'main', date: '2025-09-13 14:20', duration: '3m 55s', status: 'passed', trigger: 'manual', severityCounts: { critical: 0, high: 0, medium: 3, low: 6 }, score: 90 },
  { id: 'SCN-9037', repo: 'ml-pipeline', branch: 'main', date: '2025-09-12 11:02', duration: '5m 06s', status: 'warning', trigger: 'push', severityCounts: { critical: 2, high: 2, medium: 7, low: 11 }, score: 77 },
  { id: 'SCN-9036', repo: 'legacy-billing', branch: 'main', date: '2025-09-11 22:14', duration: '6m 41s', status: 'failed', trigger: 'push', severityCounts: { critical: 6, high: 8, medium: 14, low: 20 }, score: 54 },
  { id: 'SCN-9035', repo: 'mobile-backend', branch: 'main', date: '2025-09-11 16:38', duration: '3m 22s', status: 'passed', trigger: 'schedule', severityCounts: { critical: 0, high: 1, medium: 2, low: 7 }, score: 88 },
  { id: 'SCN-9034', repo: 'infra-terraform', branch: 'main', date: '2025-09-10 07:50', duration: '1m 58s', status: 'passed', trigger: 'push', severityCounts: { critical: 0, high: 0, medium: 1, low: 3 }, score: 92 },
  { id: 'SCN-9033', repo: 'payment-service', branch: 'feat/webhooks', date: '2025-09-09 13:27', duration: '4m 02s', status: 'failed', trigger: 'push', severityCounts: { critical: 3, high: 6, medium: 10, low: 9 }, score: 65 },
  { id: 'SCN-9032', repo: 'api-gateway', branch: 'main', date: '2025-09-08 09:32', duration: '2m 51s', status: 'passed', trigger: 'schedule', severityCounts: { critical: 0, high: 2, medium: 5, low: 7 }, score: 92 },
];

export const vulnerabilities: Vulnerability[] = [
  { id: 'v1', cve: 'CVE-2024-1234', cwe: 'CWE-89', title: 'SQL Injection in user query builder', severity: 'critical', repo: 'payment-service', file: 'src/db/queries.ts', line: 142, description: 'Unsanitized user input is concatenated directly into a SQL statement, allowing attackers to execute arbitrary queries.', remediation: 'Use parameterized queries or a prepared statement layer for all dynamic inputs.', status: 'open', detected: '2025-09-14' },
  { id: 'v2', cve: 'CVE-2024-2210', cwe: 'CWE-79', title: 'Reflected XSS in search results page', severity: 'critical', repo: 'web-dashboard', file: 'pages/search.tsx', line: 63, description: 'Search terms are rendered without HTML escaping, enabling script injection via crafted URLs.', remediation: 'Escape all rendered user input or use a safe templating layer with auto-escaping.', status: 'open', detected: '2025-09-13' },
  { id: 'v3', cve: '—', cwe: 'CWE-798', title: 'Hardcoded API credentials in config', severity: 'critical', repo: 'legacy-billing', file: 'config/prod.env', line: 8, description: 'Production API keys are committed in plaintext, exposing secrets to anyone with repo access.', remediation: 'Rotate the exposed keys and load secrets from a vault or environment variables at runtime.', status: 'open', detected: '2025-09-11' },
  { id: 'v4', cve: 'CVE-2024-3388', cwe: 'CWE-611', title: 'XML external entity injection in importer', severity: 'high', repo: 'legacy-billing', file: 'lib/invoice-parser.java', line: 210, description: 'The XML parser resolves external entities, letting attackers read local files from the server.', remediation: 'Disable external entity resolution and DTD processing on the parser factory.', status: 'open', detected: '2025-09-11' },
  { id: 'v5', cve: '—', cwe: 'CWE-295', title: 'TLS certificate verification disabled', severity: 'high', repo: 'payment-service', file: 'client/http.go', line: 77, description: 'The HTTP client skips certificate verification, enabling man-in-the-middle attacks on outbound calls.', remediation: 'Re-enable certificate chain validation and pin expected CA certificates.', status: 'open', detected: '2025-09-14' },
  { id: 'v6', cve: 'CVE-2024-4401', cwe: 'CWE-22', title: 'Path traversal in file download endpoint', severity: 'high', repo: 'api-gateway', file: 'routes/files.ts', line: 51, description: 'The download route joins user input onto a base path without normalization checks, allowing directory escape.', remediation: 'Canonicalize the resolved path and reject any result outside the allowed root.', status: 'resolved', detected: '2025-09-10' },
  { id: 'v7', cve: '—', cwe: 'CWE-307', title: 'Missing rate limit on login endpoint', severity: 'medium', repo: 'auth-service', file: 'views/login.py', line: 34, description: 'The login handler allows unlimited attempts, permitting brute-force password attacks.', remediation: 'Add per-account and per-IP rate limiting with exponential backoff.', status: 'open', detected: '2025-09-13' },
  { id: 'v8', cve: 'CVE-2024-5502', cwe: 'CWE-16', title: 'Weak cipher suite negotiated', severity: 'medium', repo: 'api-gateway', file: 'config/tls.yaml', line: 19, description: 'The TLS configuration still permits CBC cipher suites that are vulnerable to padding attacks.', remediation: 'Restrict the cipher list to AEAD suites (GCM/ChaCha20) and TLS 1.2+.', status: 'open', detected: '2025-09-09' },
  { id: 'v9', cve: '—', cwe: 'CWE-916', title: 'Password hashed with outdated algorithm', severity: 'medium', repo: 'auth-service', file: 'models/user.py', line: 88, description: 'User passwords use an unsalted legacy hash, vulnerable to large-scale offline cracking.', remediation: 'Migrate to Argon2id or bcrypt with per-user salts on next login.', status: 'open', detected: '2025-09-12' },
  { id: 'v10', cve: '—', cwe: 'CWE-1104', title: 'Outdated dependency with known advisories', severity: 'low', repo: 'ml-pipeline', file: 'requirements.txt', line: 12, description: 'Three pinned dependencies have published low-severity advisories in the last quarter.', remediation: 'Bump the affected packages to the latest patched versions.', status: 'open', detected: '2025-09-12' },
  { id: 'v11', cve: '—', cwe: 'CWE-451', title: 'Missing security headers on error pages', severity: 'low', repo: 'web-dashboard', file: 'middleware/headers.ts', line: 25, description: 'Error responses omit CSP and X-Frame-Options headers applied elsewhere.', remediation: 'Apply the header middleware to all response paths, including errors.', status: 'ignored', detected: '2025-09-08' },
  { id: 'v12', cve: '—', cwe: 'CWE-117', title: 'Log injection via unsanitized user agent', severity: 'low', repo: 'mobile-backend', file: 'utils/logger.kt', line: 40, description: 'User-agent strings are written to logs without sanitization, allowing forged log entries.', remediation: 'Strip control characters before writing untrusted input to logs.', status: 'open', detected: '2025-09-06' },
];

export const pipelineStages: PipelineRun['stages'] = [
  { id: 's1', name: 'Code', icon: 'Code', status: 'success', duration: '0m 12s', detail: 'Cloned osec-labs/payment-service@main (commit 4f2a9c1). 214 files, 18.4k LOC.' },
  { id: 's2', name: 'Build', icon: 'Hammer', status: 'success', duration: '1m 46s', detail: 'Docker image built: osec/payment-service:9c4f2a1. Image size 148 MB, 2 warnings.' },
  { id: 's3', name: 'Test', icon: 'FlaskConical', status: 'success', duration: '0m 58s', detail: '312 tests executed. 311 passed, 1 skipped. Coverage 84.2%.' },
  { id: 's4', name: 'Security Analysis', icon: 'ShieldCheck', status: 'failed', duration: '2m 11s', detail: 'SAST + dependency scan found 4 critical issues. Policy "critical=0" not met — pipeline blocked.' },
  { id: 's5', name: 'Report', icon: 'FileBarChart', status: 'pending', duration: '—', detail: 'Waiting for Security Analysis to complete.' },
  { id: 's6', name: 'Deployment', icon: 'Rocket', status: 'pending', duration: '—', detail: 'Blocked by failed Security Analysis gate.' },
];

export const pipelineRuns: PipelineRun[] = [
  { id: 'run-1', repo: 'payment-service', startedAt: '2025-09-14 08:11', trigger: 'push', status: 'failed', stages: pipelineStages },
  {
    id: 'run-2', repo: 'api-gateway', startedAt: '2025-09-14 09:32', trigger: 'schedule', status: 'success',
    stages: [
      { id: 's1', name: 'Code', icon: 'Code', status: 'success', duration: '0m 09s', detail: 'Cloned osec-labs/api-gateway@main (commit 8d1e77b). 187 files.' },
      { id: 's2', name: 'Build', icon: 'Hammer', status: 'success', duration: '1m 12s', detail: 'Bundle compiled, 0 warnings. Artifact 41 MB.' },
      { id: 's3', name: 'Test', icon: 'FlaskConical', status: 'success', duration: '0m 44s', detail: '428 tests executed. 428 passed. Coverage 91.7%.' },
      { id: 's4', name: 'Security Analysis', icon: 'ShieldCheck', status: 'success', duration: '1m 38s', detail: '0 critical, 1 high (below threshold). All gates passed.' },
      { id: 's5', name: 'Report', icon: 'FileBarChart', status: 'success', duration: '0m 06s', detail: 'Report SCN-9040 generated and attached to run.' },
      { id: 's6', name: 'Deployment', icon: 'Rocket', status: 'success', duration: '0m 52s', detail: 'Deployed to staging cluster eu-west-1. Health checks green.' },
    ],
  },
  {
    id: 'run-3', repo: 'web-dashboard', startedAt: '2025-09-13 19:45', trigger: 'push', status: 'success',
    stages: [
      { id: 's1', name: 'Code', icon: 'Code', status: 'success', duration: '0m 14s', detail: 'Cloned osec-labs/web-dashboard@develop (commit b77c2aa).' },
      { id: 's2', name: 'Build', icon: 'Hammer', status: 'success', duration: '1m 30s', detail: 'Vite production build completed. Bundle 2.1 MB gzipped.' },
      { id: 's3', name: 'Test', icon: 'FlaskConical', status: 'success', duration: '0m 39s', detail: '204 tests executed. 203 passed, 1 skipped.' },
      { id: 's4', name: 'Security Analysis', icon: 'ShieldCheck', status: 'success', duration: '1m 44s', detail: '1 critical found but waived by policy exception EXP-118.' },
      { id: 's5', name: 'Report', icon: 'FileBarChart', status: 'success', duration: '0m 05s', detail: 'Report SCN-9039 generated.' },
      { id: 's6', name: 'Deployment', icon: 'Rocket', status: 'success', duration: '0m 47s', detail: 'Deployed to preview environment.' },
    ],
  },
  {
    id: 'run-4', repo: 'legacy-billing', startedAt: '2025-09-11 22:14', trigger: 'push', status: 'failed',
    stages: [
      { id: 's1', name: 'Code', icon: 'Code', status: 'success', duration: '0m 22s', detail: 'Cloned osec-labs/legacy-billing@main (commit 1a0f4e9).' },
      { id: 's2', name: 'Build', icon: 'Hammer', status: 'success', duration: '2m 40s', detail: 'Maven build completed with 14 deprecation warnings.' },
      { id: 's3', name: 'Test', icon: 'FlaskConical', status: 'failed', duration: '1m 03s', detail: '2 tests failed: InvoiceRoundoffTest, TaxLineParserTest.' },
      { id: 's4', name: 'Security Analysis', icon: 'ShieldCheck', status: 'failed', duration: '2m 51s', detail: '6 critical issues detected. Hard gate blocked the run.' },
      { id: 's5', name: 'Report', icon: 'FileBarChart', status: 'success', duration: '0m 08s', detail: 'Failure report SCN-9036 generated.' },
      { id: 's6', name: 'Deployment', icon: 'Rocket', status: 'pending', duration: '—', detail: 'Not attempted — upstream stages failed.' },
    ],
  },
];

export const policies: Policy[] = [
  { id: 'p1', name: 'Zero Critical Policy', description: 'Fail any scan that reports a critical severity vulnerability.', category: 'threshold', enabled: true, config: { maxCritical: 0 } },
  { id: 'p2', name: 'High Severity Limit', description: 'Fail the pipeline when high severity findings exceed the allowed budget.', category: 'threshold', enabled: true, config: { maxHigh: 3 } },
  { id: 'p3', name: 'Deployment Security Gate', description: 'Block deployment until the Security Analysis stage passes.', category: 'gate', enabled: true, config: { gate: 'security-analysis' } },
  { id: 'p4', name: 'Stale Dependency Check', description: 'Warn when dependencies have advisories older than 90 days.', category: 'compliance', enabled: true, config: { maxAgeDays: 90 } },
  { id: 'p5', name: 'Secrets Detection', description: 'Fail scans that detect hardcoded secrets, keys or tokens in source.', category: 'gate', enabled: true, config: { failOn: 'any' } },
  { id: 'p6', name: 'Coverage Floor', description: 'Warn when test coverage drops below the configured floor.', category: 'compliance', enabled: false, config: { minCoverage: 70 } },
];

export const integrations: Integration[] = [
  { id: 'i1', name: 'GitHub', category: 'Source Control', description: 'Sync repositories, branches and pull requests for continuous scanning.', connected: true, config: [{ label: 'Organization', value: 'osec-labs' }, { label: 'Webhook', value: 'Active' }] },
  { id: 'i2', name: 'Docker', category: 'Containers', description: 'Scan container images for vulnerabilities before they are pushed to the registry.', connected: true, config: [{ label: 'Registry', value: 'registry.osec.dev' }, { label: 'Scan on push', value: 'Enabled' }] },
  { id: 'i3', name: 'GitHub Actions', category: 'CI/CD', description: 'Run OSEC scans as a step inside your existing GitHub Actions workflows.', connected: false, config: [{ label: 'Runner', value: 'ubuntu-latest' }] },
  { id: 'i4', name: 'Slack', category: 'Notifications', description: 'Send critical findings and pipeline results to a Slack channel.', connected: false, config: [{ label: 'Channel', value: '#security-alerts' }] },
  { id: 'i5', name: 'Email', category: 'Notifications', description: 'Daily digest and instant alerts for critical vulnerabilities.', connected: true, config: [{ label: 'Recipients', value: 'security@osec.dev' }, { label: 'Digest', value: 'Daily 09:00' }] },
  { id: 'i6', name: 'Jira', category: 'Issue Tracking', description: 'Create Jira tickets automatically for confirmed vulnerabilities.', connected: false, config: [{ label: 'Project', value: 'SEC' }] },
];

export const teamMembers: TeamMember[] = [
  { id: 't1', name: 'Ava Martinez', email: 'ava@osec.dev', role: 'Admin', status: 'active', lastActive: '2 min ago', initials: 'AM' },
  { id: 't2', name: 'Daniel Kim', email: 'daniel@osec.dev', role: 'Developer', status: 'active', lastActive: '1 hr ago', initials: 'DK' },
  { id: 't3', name: 'Priya Nair', email: 'priya@osec.dev', role: 'Admin', status: 'active', lastActive: '3 hr ago', initials: 'PN' },
  { id: 't4', name: 'Tom Becker', email: 'tom@osec.dev', role: 'Viewer', status: 'active', lastActive: 'Yesterday', initials: 'TB' },
  { id: 't5', name: 'Lena Osei', email: 'lena@osec.dev', role: 'Developer', status: 'invited', lastActive: 'Pending', initials: 'LO' },
  { id: 't6', name: 'Marcus Reid', email: 'marcus@osec.dev', role: 'Viewer', status: 'active', lastActive: '4 days ago', initials: 'MR' },
];

export const alerts: SecurityAlert[] = [
  { id: 'a1', severity: 'critical', title: 'SQL injection detected in payment-service', repo: 'payment-service', time: '18 min ago' },
  { id: 'a2', severity: 'critical', title: 'Hardcoded secrets found in legacy-billing', repo: 'legacy-billing', time: '2 hr ago' },
  { id: 'a3', severity: 'high', title: 'TLS verification disabled in payment-service', repo: 'payment-service', time: '6 hr ago' },
  { id: 'a4', severity: 'medium', title: 'Login endpoint missing rate limiting', repo: 'auth-service', time: 'Yesterday' },
  { id: 'a5', severity: 'low', title: 'Outdated dependencies in ml-pipeline', repo: 'ml-pipeline', time: '2 days ago' },
];

export const reportHistory: ReportSummary[] = [
  { id: 'rep-1', name: 'Q3 Security Audit — Full', period: 'Jul – Sep 2025', repos: 24, scans: 412, score: 86, critical: 17, createdAt: '2025-09-14', format: 'PDF' },
  { id: 'rep-2', name: 'August Monthly Summary', period: 'Aug 2025', repos: 22, scans: 388, score: 82, critical: 24, createdAt: '2025-09-01', format: 'PDF' },
  { id: 'rep-3', name: 'Payment Services Deep Dive', period: 'Aug – Sep 2025', repos: 3, scans: 61, score: 64, critical: 9, createdAt: '2025-09-12', format: 'CSV' },
  { id: 'rep-4', name: 'Compliance Snapshot — ISO 27001', period: 'Q3 2025', repos: 24, scans: 412, score: 88, critical: 15, createdAt: '2025-08-28', format: 'PDF' },
  { id: 'rep-5', name: 'July Monthly Summary', period: 'Jul 2025', repos: 20, scans: 351, score: 74, critical: 31, createdAt: '2025-08-01', format: 'CSV' },
];

export const severityMeta: Record<Severity, { label: string; text: string; bg: string; border: string; dot: string }> = {
  critical: { label: 'Critical', text: 'text-red-400', bg: 'bg-red-500/10', border: 'border-red-500/30', dot: 'bg-red-400' },
  high: { label: 'High', text: 'text-orange-400', bg: 'bg-orange-500/10', border: 'border-orange-500/30', dot: 'bg-orange-400' },
  medium: { label: 'Medium', text: 'text-yellow-400', bg: 'bg-yellow-500/10', border: 'border-yellow-500/30', dot: 'bg-yellow-400' },
  low: { label: 'Low', text: 'text-emerald-400', bg: 'bg-emerald-500/10', border: 'border-emerald-500/30', dot: 'bg-emerald-400' },
};

export const statusMeta: Record<string, { label: string; text: string; bg: string; border: string; dot: string }> = {
  passed: { label: 'Passed', text: 'text-emerald-400', bg: 'bg-emerald-500/10', border: 'border-emerald-500/30', dot: 'bg-emerald-400' },
  success: { label: 'Success', text: 'text-emerald-400', bg: 'bg-emerald-500/10', border: 'border-emerald-500/30', dot: 'bg-emerald-400' },
  failed: { label: 'Failed', text: 'text-red-400', bg: 'bg-red-500/10', border: 'border-red-500/30', dot: 'bg-red-400' },
  running: { label: 'Running', text: 'text-blue-400', bg: 'bg-blue-500/10', border: 'border-blue-500/30', dot: 'bg-blue-400' },
  queued: { label: 'Queued', text: 'text-slate-400', bg: 'bg-slate-500/10', border: 'border-slate-500/30', dot: 'bg-slate-400' },
  warning: { label: 'Warning', text: 'text-yellow-400', bg: 'bg-yellow-500/10', border: 'border-yellow-500/30', dot: 'bg-yellow-400' },
  pending: { label: 'Pending', text: 'text-slate-400', bg: 'bg-slate-500/10', border: 'border-slate-500/30', dot: 'bg-slate-400' },
};
