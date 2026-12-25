import type { HelpArticle } from './types';

export const helpArticles: HelpArticle[] = [
  { id: 'h1', title: 'Connect your first repository', category: 'Getting Started', summary: 'Add a GitHub repository so RepoKavach can scan it.', body: [
    'On the Repositories page, select Add Repository and paste the GitHub link. RepoKavach reads its details, branches and recent commits from GitHub.',
    'Public repositories work without any setup. For private ones, connect GitHub on the Integrations page and choose the repositories there.',
  ] },
  { id: 'h15', title: 'Organizations and workspaces', category: 'Getting Started', summary: 'Separate companies and teams, and decide who gets in.', body: [
    'An organization is a company. Whoever creates it is its Owner. It contains one or more workspaces, and each workspace has its own members, repositories, scans, policies, approvals and reports. No organization can see anything of another.',
    'Owners manage everything. Admins change the company profile, create workspaces and manage everybody below them. Security Managers set policies and approval deadlines and see security events. Developers work in the workspaces they were given, and Viewers can only read. An Owner can change the permissions of one person.',
    'What somebody may do inside a workspace is set for each one: Admin, Developer or Viewer. Nobody opens a workspace without access to it, and a Viewer of the organization stays read-only everywhere.',
    'Invite people in the Organization Panel, under Members or Team & Access. Somebody who already uses RepoKavach joins with their existing account and can belong to several organizations. Switch between them at the top of the sidebar. The link in an invitation expires. You can send it again under Members.',
    'Deactivating somebody signs them out and ends their access at once, but keeps their roles, tasks and results. Activate them to give everything back. Removing them ends it for good.',
    'Only an empty workspace can be deleted. An organization always keeps at least one active Owner, and a workspace at least one active admin.',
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
  { id: 'h17', title: 'Exploited vulnerabilities come first', category: 'Scanning', summary: 'See what attackers already use.', body: [
    'RepoKavach compares every vulnerability that has a CVE number with two public lists, twice a day. CISA lists those that attackers are known to use. EPSS by FIRST estimates the chance of attacks in the next 30 days.',
    'Exploited vulnerabilities are marked and come first on the Vulnerabilities page. Fix them before anything else, even if their severity is only medium. You are notified when an open finding joins the list.',
    'Findings in your own code have no CVE number, so these lists say nothing about them. No mark does not mean no risk.',
  ] },
  { id: 'h18', title: 'Scheduled scans', category: 'Scanning', summary: 'Check code again that nobody changes.', body: [
    'New vulnerabilities are published every day, also for old dependencies. Turn on daily or weekly scans on the page of a repository. They check its primary branch at night and look at everything that applies.',
    'You are notified only if something is new or goes wrong.',
  ] },
  { id: 'h4', title: 'Enforcing policies', category: 'Policies', summary: 'Decide what makes a scan pass, warn or fail.', body: [
    'Severity Threshold policies fail a scan with more critical or high findings than you allow. Gate policies fail a scan that contains any secret, or a vulnerability that is known to be exploited, whatever its severity. Compliance policies only warn, for example about advisories that have been public for a long time.',
    'Changes apply to the next scan. Only admins and people who manage security can change policies.',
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
    'Every request for approval gets a deadline. Admins set the hours in the Organization Panel under Approval Deadlines, separately for critical, high and other fixes and for pipelines. All hours count, including nights and weekends.',
    'Approvers are reminded in the app and by email until they decide. When the deadline passes, the approver and the person who asked are told that it is overdue, and it is escalated.',
    'An overdue fix goes to the next manager in the reporting line, one level at a time, and finally to the admins outside it, who may then decide too. An overdue pipeline goes to the most senior admins. Nobody can ever approve their own fix.',
  ] },
  { id: 'h10', title: 'Working with the AI agent', category: 'Getting Started', summary: 'Give tasks in your own words.', body: [
    'The agent can look up scans, vulnerabilities, pipelines, reports and the team. It can start and cancel scans, assign vulnerabilities, create remediation tasks, run pipelines, explain why one is blocked and generate reports.',
    'It works with your own permissions and follows the same rules as the app. Before it cancels something, runs a pipeline or gives work to a person, it shows what will happen and waits until you authorize it.',
    'It cannot approve or release anything, close or ignore vulnerabilities. A person decides that. Everything it does is listed in the action log.',
    'Your messages and the security data it reads are sent to Google Gemini. Source code is not sent. Its answers can be wrong, so check important ones.',
  ] },
  { id: 'h19', title: 'Plans, export and deletion', category: 'Getting Started', summary: 'See what you use, and take your data with you.', body: [
    'Plan & Usage in the Organization Panel shows members, repositories and scans of this month. At a limit, nothing is deleted: only new members, repositories or scans have to wait. The people who run the server can change the plan.',
    'Owners can export all data of the organization as one file under Company Profile, and delete the organization there. It is removed after 7 days, and every Owner can stop that until then.',
    'You can delete your own account in Settings, Security. If you are the only Owner of an organization with other members, make somebody else Owner first.',
  ] },
  { id: 'h11', title: 'The three panels', category: 'Getting Started', summary: 'Where to work, where to manage, and who sees what.', body: [
    'The User Panel is for daily work: scans, repositories, vulnerabilities, pipelines and reports. Everybody has it.',
    'The Organization Panel is for managing your company and the workspace you are in: profile, members, team, policies, approval deadlines, integrations, background jobs and the activity log. You can open it if you help to run the organization or are an admin of the workspace. Others find the team, policies, integrations and activity log in the User Panel, to read.',
    'The Platform Admin Panel is only for the people who run this server. It lists all organizations and shows the health of the server and its Docker. Platform admins can change the profile and members of an organization, which is recorded in its activity log. They cannot open its repositories, scans or findings.',
    'Change between your panels in the menu under your name.',
    'The Activity Log also has a Security tab for people who manage security: sign-ins, failed and blocked sign-ins, sign-outs, password and email changes, two-factor changes and recovery, each with the IP address. Nobody can edit or delete entries. Check Integrity shows whether somebody changed them directly in the database.',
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
    'The Docker page in the Platform Admin Panel shows the state, health, use and ports of every container, its last log lines and settings that put the server at risk, such as privileged mode or ports open to other computers. RepoKavach only reads. It cannot start, stop or change anything.',
    'To scan an image, link it to its repository on the repository page. The scan checks its system and application packages, except Java archives. Findings count towards the score, the policies and the closure approvals like all others, and the image becomes a mandatory check of the pipeline.',
    'RepoKavach scans the image as it is on the server at that moment, so build it before you push. If the image says which commit it was built from, the scan tells you whether that is the scanned one. If Docker or the image is not available, the scan ends with an error and never counts as passed.',
  ] },
  { id: 'h16', title: 'Scanning in GitHub Actions and other build servers', category: 'Integrations', summary: 'Stop a change before it is merged.', body: [
    'An admin creates an API key under Integrations, Build Servers. The page shows a workflow for GitHub Actions and the commands for every other build server with bash. Save the key as a secret of the build server. It is shown only once, and can only start scans and read their results.',
    'Choose when a build stops: when a blocking policy is not met, or only when the change adds critical or high findings that the default branch does not have. The second suits projects with many old findings.',
    'The scans appear in Scan History like all others and count towards the plan. The build server must be able to reach RepoKavach. On GitHub, the findings can also be shown on the pull request.',
  ] },
  { id: 'h6', title: 'Connecting Slack, Email and Jira', category: 'Integrations', summary: 'Send results to the tools your team already uses.', body: [
    'Slack receives the result of every scan you start. Scheduled scans report only new problems and errors. Email goes out when a scan fails or finds new critical problems. Jira gets a ticket for each new critical finding, up to 10 per scan.',
    'RepoKavach contacts the service when you connect it, so a wrong setting shows up immediately. Keys and tokens are stored encrypted and never shown again.',
  ] },
];

export const faqs: { q: string; a: string }[] = [
  { q: 'Does RepoKavach store my source code?', a: 'No. The code is downloaded to a temporary folder on the RepoKavach server, read by the scanners and deleted when the scan ends. Findings are kept, including file names and line numbers. Secret values are never stored.' },
  { q: 'Does RepoKavach run my code?', a: 'No. The scanners only read files. They run in locked containers without internet access, or directly on the server if it was set up without Docker. The New Scan page tells you which applies; without Docker, scan only repositories you trust.' },
  { q: 'Can I scan private repositories?', a: 'Yes, if this server is set up for it. Connect your GitHub account on the Integrations page, or use an organization that an admin has linked. You choose on GitHub which repositories RepoKavach may read.' },
  { q: 'How do I ignore a finding that is not relevant?', a: 'Open it on the Vulnerabilities page, choose Ignore Finding and give a reason. For critical and high findings, choose Report False Positive, which needs approval. Ignored findings no longer affect scores or policies, but stay visible.' },
  { q: 'Who can do what?', a: 'Admins manage policies, integrations and the team. Developers connect repositories, run scans, create reports and update findings. Viewers can only look.' },
  { q: 'Do scans run automatically?', a: 'Yes, if an admin turns on automatic pipelines on a repository page and, for repositories added by link, adds the webhook on GitHub. Every push and pull request then starts the security pipeline. You can also scan every day or week, and from your build server.' },
];
