import type { HelpArticle } from './types';

export const helpArticles: HelpArticle[] = [
  { id: 'h1', title: 'Connect your first repository', category: 'Getting Started', summary: 'Add a GitHub repository so RepoKavach can scan it.', body: [
    'On the Repositories page, select Add Repository and paste the GitHub link. RepoKavach reads its details, branches and recent commits from GitHub.',
    'Public repositories work without any setup. For private ones, connect GitHub on the Integrations page and choose the repositories there.',
  ] },
  { id: 'h2', title: 'Running and configuring scans', category: 'Scanning', summary: 'Choose the checks and the branch for each scan.', body: [
    'Static Analysis reads your source code with Semgrep, and Bandit for Python. Dependency Scan checks third-party packages with Trivy. Secrets Detection looks for committed keys with Gitleaks. Infrastructure as Code checks Dockerfiles, Terraform and Kubernetes files with Trivy. Container Image checks the packages in the Docker image linked to the repository, also with Trivy.',
    'Pick a profile or switch checks on and off yourself. Scans run one at a time, and most take from under a minute to a few minutes.',
    'If a scanner cannot finish, the scan is marked Error and gets no score. It is never shown as passed.',
  ] },
  { id: 'h3', title: 'Understanding severity and scores', category: 'Scanning', summary: 'How findings are graded and how the score is worked out.', body: [
    'Critical findings need action now. Fix High within 7 days, Medium within 30 days, and plan Low alongside normal work.',
    'The security score starts at 100. Each open finding lowers it: critical by 25, high by 10, medium by 3 and low by 1, down to 0.',
    'A medium or low finding closes itself when a later scan of the same branch no longer detects it. Critical and high findings also need an approved closure. If you mark one resolved but it is still in the code, the next scan opens it again.',
  ] },
  { id: 'h4', title: 'Enforcing policies', category: 'Policies', summary: 'Decide what makes a scan pass, warn or fail.', body: [
    'Severity Threshold policies fail a scan with more critical or high findings than you allow. The gate policy fails a scan that contains any secret. Compliance policies only warn, for example about advisories that have been public for a long time.',
    'Changes apply to the next scan. Only admins can change policies.',
  ] },
  { id: 'h7', title: 'The mandatory security pipeline', category: 'Policies', summary: 'How a change gets from a commit to production.', body: [
    'Every change passes five stages in order: Development, Security Scanning, Vulnerability Fixing, Approval and Production. No stage can be skipped, and all security checks always run. If a Docker image is linked to the repository, it is checked too.',
    'If a blocking policy is not met, the pipeline stops at Vulnerability Fixing and shows why. Push a fix to the same branch, and the same pipeline scans the new commit.',
    'Only admins can approve. An approval counts for one commit, and policies are checked again when you approve and when you release. Production records that a commit is cleared for release. RepoKavach does not deploy your software.',
  ] },
  { id: 'h8', title: 'Closing vulnerabilities with N+2 approval', category: 'Policies', summary: 'Submit evidence for a fix and get it approved.', body: [
    'Critical and high findings block production until their fix is approved. In the Remediation Center, open the finding and submit a description, the commit with the fix and any supporting details.',
    'The approver is the manager of your manager (N+2), or anyone above. Admins set who reports to whom on the Team page. If your reporting line is shorter, another admin decides. Nobody can approve their own fix.',
    'A fix can be approved once a finished scan of the submitted commit no longer finds the problem. A rejected fix comes back to you with a comment. A false positive goes through the same approval.',
  ] },
  { id: 'h9', title: 'Approval deadlines, reminders and escalation', category: 'Policies', summary: 'What happens when an approval takes too long.', body: [
    'Every request for approval gets a deadline. Admins set the hours in Settings under Approvals, separately for critical, high and other fixes and for pipelines. All hours count, including nights and weekends.',
    'Approvers are reminded in the app and by email until they decide. When the deadline passes, the approver and the person who asked are told that it is overdue, and it is escalated.',
    'An overdue fix goes to the next manager in the reporting line, one level at a time, and finally to the admins outside it, who may then decide too. An overdue pipeline goes to the most senior admins. Nobody can ever approve their own fix.',
  ] },
  { id: 'h10', title: 'Working with the AI agent', category: 'Getting Started', summary: 'Give tasks in your own words.', body: [
    'The agent can look up scans, vulnerabilities, pipelines, reports and the team. It can start and cancel scans, assign vulnerabilities, create remediation tasks, run pipelines, explain why one is blocked and generate reports.',
    'It works with your own permissions and follows the same rules as the app. Before it cancels something, runs a pipeline or gives work to a person, it shows what will happen and waits until you authorize it.',
    'It cannot approve or release anything, close or ignore vulnerabilities. A person decides that. Everything it does is listed in the action log.',
    'Your messages and the security data it reads are sent to Google Gemini. Source code is not sent. Its answers can be wrong, so check important ones.',
  ] },
  { id: 'h11', title: 'Using the admin panel', category: 'Getting Started', summary: 'See how the workspace is used and whether the platform works.', body: [
    'Admins open it from the bottom of the sidebar or from the user menu. It shows only your own workspace. The dashboard covers active members, scan outcomes, waiting approvals, open pipelines and recent activity.',
    'Platform Health checks the database, the scan worker, the scanners, email, GitHub and Gemini, and says what is wrong if one does not work. These services belong to the server and are shared by all its workspaces.',
    'If the database or the server stops answering, a warning appears on every page and the health results are shown as unknown. RepoKavach reconnects by itself, and the pages continue without a reload.',
    'Team, policies, approval deadlines and integrations can be managed there too. They are the same pages and settings as in the rest of the app.',
    'The Activity Log also has a Security tab that only admins see: sign-ins, failed and blocked sign-ins, sign-outs, password and email changes, two-factor changes and recovery, each with the IP address. Nobody can edit or delete entries. Check Integrity shows whether somebody changed them directly in the database.',
  ] },
  { id: 'h5', title: 'Generating and exporting reports', category: 'Reports', summary: 'Create PDF and CSV reports from your scan results.', body: [
    'The PDF is a readable summary for sharing. The CSV lists every finding, for spreadsheets and further analysis.',
    'Each report is a snapshot. It stays in Report History and does not change when new scans run.',
  ] },
  { id: 'h13', title: 'Connecting GitHub accounts and organizations', category: 'Integrations', summary: 'Give access to private repositories, and take it back.', body: [
    'Open GitHub on the Integrations page and connect your own account. On GitHub you choose which repositories RepoKavach may read. It gets read access only and cannot change anything there.',
    'Personal repositories you add are visible only to you. Admins do not see them, their scans or their findings, and cannot use or end your connection. Pipelines, closure approvals and tasks for others need other people, so share the repository first on its page.',
    'An admin can link an organization if GitHub confirms that they own it. Members then add those of its repositories that they can change on GitHub. What they add is visible to the whole workspace.',
    'You can disconnect at any time, here or on GitHub. Access ends at once: scans then end with an error, and existing results stay. When a member is removed from the workspace, their connection and the repositories they never shared are deleted.',
    'Automatic pipelines need no webhook of their own for these repositories. Turn them on on the repository page. GitHub must be able to reach the server for this.',
  ] },
  { id: 'h12', title: 'Connecting Docker and scanning images', category: 'Integrations', summary: 'Watch containers, find risky settings and check images.', body: [
    'An admin connects Docker on the Integrations page with the access key of the server. The person who runs the server sets it as DOCKER_ACCESS_KEY. The key is needed because every workspace shares the same Docker. Changing it ends the access of all workspaces.',
    'The Docker page in the admin panel shows the state, health, use and ports of every container, its last log lines and settings that put the server at risk, such as privileged mode or ports open to other computers. RepoKavach only reads. It cannot start, stop or change anything.',
    'To scan an image, link it to its repository on the repository page. The scan checks its system and application packages, except Java archives. Findings count towards the score, the policies and the closure approvals like all others, and the image becomes a mandatory check of the pipeline.',
    'RepoKavach scans the image as it is on the server at that moment, so build it before you push. If the image says which commit it was built from, the scan tells you whether that is the scanned one. If Docker or the image is not available, the scan ends with an error and never counts as passed.',
  ] },
  { id: 'h6', title: 'Connecting Slack, Email and Jira', category: 'Integrations', summary: 'Send results to the tools your team already uses.', body: [
    'Slack receives the result of every scan. Email goes out when a scan fails or finds new critical problems. Jira gets a ticket for each new critical finding, up to 10 per scan.',
    'RepoKavach contacts the service when you connect it, so a wrong setting shows up immediately. Keys and tokens are stored encrypted and never shown again.',
  ] },
];

export const faqs: { q: string; a: string }[] = [
  { q: 'Does RepoKavach store my source code?', a: 'No. The code is downloaded to a temporary folder on the RepoKavach server, read by the scanners and deleted when the scan ends. Findings are kept, including file names and line numbers. Secret values are never stored.' },
  { q: 'Does RepoKavach run my code?', a: 'No. The scanners only read files. They run in locked containers without internet access, or directly on the server if it was set up without Docker. The New Scan page tells you which applies; without Docker, scan only repositories you trust.' },
  { q: 'Can I scan private repositories?', a: 'Yes, if this server is set up for it. Connect your GitHub account on the Integrations page, or use an organization that an admin has linked. You choose on GitHub which repositories RepoKavach may read.' },
  { q: 'How do I ignore a finding that is not relevant?', a: 'Open it on the Vulnerabilities page, choose Ignore Finding and give a reason. For critical and high findings, choose Report False Positive, which needs approval. Ignored findings no longer affect scores or policies, but stay visible.' },
  { q: 'Who can do what?', a: 'Admins manage policies, integrations and the team. Developers connect repositories, run scans, create reports and update findings. Viewers can only look.' },
  { q: 'Do scans run automatically?', a: 'Yes, if an admin turns on automatic pipelines on a repository page and, for repositories added by link, adds the webhook on GitHub. Every push and pull request then starts the security pipeline.' },
];
