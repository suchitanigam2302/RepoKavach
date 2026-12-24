import type { HelpArticle } from './types';

export const helpArticles: HelpArticle[] = [
  { id: 'h1', title: 'Connect your first repository', category: 'Getting Started', summary: 'Link a public GitHub repository so RepoKavach can scan it.', body: [
    'On the Repositories page, select Add Repository and paste the GitHub link. RepoKavach reads its details, branches and recent commits from GitHub.',
    'Public repositories work without any setup. Private repositories are not supported yet.',
  ] },
  { id: 'h2', title: 'Running and configuring scans', category: 'Scanning', summary: 'Choose the checks and the branch for each scan.', body: [
    'Static Analysis reads your source code with Semgrep, and Bandit for Python. Dependency Scan checks third-party packages with Trivy. Secrets Detection looks for committed keys with Gitleaks. Infrastructure as Code checks Dockerfiles, Terraform and Kubernetes files with Trivy.',
    'Pick a profile or switch checks on and off yourself. Scans run one at a time, and most take from under a minute to a few minutes.',
    'If a scanner cannot finish, the scan is marked Error and gets no score. It is never shown as passed.',
  ] },
  { id: 'h3', title: 'Understanding severity and scores', category: 'Scanning', summary: 'How findings are graded and how the score is worked out.', body: [
    'Critical findings need action now. Fix High within 7 days, Medium within 30 days, and plan Low alongside normal work.',
    'The security score starts at 100. Each open finding lowers it: critical by 25, high by 10, medium by 3 and low by 1, down to 0.',
    'A finding closes itself when a later scan of the same branch no longer detects it. If you mark one resolved but it is still in the code, the next scan opens it again.',
  ] },
  { id: 'h4', title: 'Enforcing policies', category: 'Policies', summary: 'Decide what makes a scan pass, warn or fail.', body: [
    'Severity Threshold policies fail a scan with more critical or high findings than you allow. The gate policy fails a scan that contains any secret. Compliance policies only warn, for example about advisories that have been public for a long time.',
    'Changes apply to the next scan. Only admins can change policies.',
  ] },
  { id: 'h5', title: 'Generating and exporting reports', category: 'Reports', summary: 'Create PDF and CSV reports from your scan results.', body: [
    'The PDF is a readable summary for sharing. The CSV lists every finding, for spreadsheets and further analysis.',
    'Each report is a snapshot. It stays in Report History and does not change when new scans run.',
  ] },
  { id: 'h6', title: 'Connecting Slack, Email and Jira', category: 'Integrations', summary: 'Send results to the tools your team already uses.', body: [
    'Slack receives the result of every scan. Email goes out when a scan fails or finds new critical problems. Jira gets a ticket for each new critical finding, up to 10 per scan.',
    'RepoKavach contacts the service when you connect it, so a wrong setting shows up immediately. Keys and tokens are stored encrypted and never shown again.',
  ] },
];

export const faqs: { q: string; a: string }[] = [
  { q: 'Does RepoKavach store my source code?', a: 'No. The code is downloaded to a temporary folder on the RepoKavach server, read by the scanners and deleted when the scan ends. Findings are kept, including file names and line numbers. Secret values are never stored.' },
  { q: 'Does RepoKavach run my code?', a: 'No. The scanners only read files. They run in locked containers without internet access, or directly on the server if it was set up without Docker. The New Scan page tells you which applies; without Docker, scan only repositories you trust.' },
  { q: 'Can I scan private repositories?', a: 'Not yet. Only public GitHub repositories are supported for now.' },
  { q: 'How do I ignore a finding that is not relevant?', a: 'Open it on the Vulnerabilities page, choose Ignore Finding and give a reason. Ignored findings no longer affect scores or policies, but stay visible.' },
  { q: 'Who can do what?', a: 'Admins manage policies, integrations and the team. Developers connect repositories, run scans, create reports and update findings. Viewers can only look.' },
  { q: 'Do scans run automatically?', a: 'Not yet. Start each scan from the New Scan page.' },
];
