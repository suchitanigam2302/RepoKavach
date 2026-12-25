// Guided tour of RepoKavach in a visible Chrome window. Needs the app running.
// Usage: node e2e/demo.mjs          (add --check for a fast, hidden run)
import { chromium } from 'playwright-core';
import { confirmEmail, openPage } from './app.mjs';

const check = process.argv.includes('--check');
const base = process.env.BASE_URL ?? 'http://localhost:5180';
const account = { name: 'Demo User', workspace: 'Demo Workspace', email: process.env.DEMO_EMAIL ?? 'demo@example.com', password: 'osec-demo-2026' };

const browser = await chromium.launch({ channel: 'chrome', headless: check, slowMo: check ? 0 : 350, args: ['--start-maximized'] });
const page = await (await browser.newContext({ viewport: check ? { width: 1440, height: 900 } : null })).newPage();
page.setDefaultTimeout(15_000);
const REPO = process.env.REPO_URL ?? 'https://github.com/OWASP/NodeGoat';
const shots = process.env.SHOTS;
const shot = async (name) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };
const problems = [];
page.on('pageerror', (e) => problems.push(e.message));
page.on('console', (m) => { if (m.type() === 'error' && !/40[19]/.test(m.text())) problems.push(m.text()); });

async function say(kind, text, seconds = 5) {
  await page.evaluate(([kind, text]) => {
    let box = document.getElementById('osec-demo');
    if (!box) {
      box = document.createElement('div');
      box.id = 'osec-demo';
      box.style.cssText = 'position:fixed;left:50%;bottom:28px;transform:translateX(-50%);z-index:9999;max-width:760px;padding:16px 24px;border-radius:12px;background:#fff;color:#0f172a;font:500 17px/1.45 Inter,sans-serif;box-shadow:0 12px 40px rgba(0,0,0,.6);pointer-events:none';
      document.body.append(box);
    }
    const tag = document.createElement('b');
    tag.textContent = `${kind}  `;
    tag.style.color = { WORKS: '#047857', 'REAL DATA': '#047857' }[kind] ?? '#1d4ed8';
    box.replaceChildren(tag, text);
  }, [kind, text]);
  console.log(`${kind}: ${text}`);
  await page.waitForTimeout(check ? 50 : seconds * 1000);
}
const open = (path) => openPage(page, path);
const btn = (name) => page.getByRole('button', { name, exact: true });

try {
  await page.goto(`${base}/register`);
  await page.getByLabel('Full name').waitFor();
  await say('WELCOME', 'This is a tour of RepoKavach. Sit back: it clicks by itself. First, creating a workspace.');
  await page.getByLabel('Full name').fill(account.name);
  await page.getByLabel('Organization name').fill('Demo Company');
  await page.getByLabel('Workspace name').fill(account.workspace);
  await page.getByLabel('Work email').fill(account.email);
  await page.getByLabel('Password').fill(account.password);
  await btn('Create workspace').click();
  const overview = page.getByRole('heading', { name: 'Security Overview' });
  const taken = page.getByText('already exists');
  await page.locator('aside').or(taken).first().waitFor();
  if (await taken.isVisible()) {
    await page.getByRole('link', { name: 'Sign in' }).click();
    await page.getByLabel('Email').fill(account.email);
    await page.getByLabel('Password').fill(account.password);
    await btn('Sign in').click();
    await page.locator('aside').waitFor();
  }
  await confirmEmail(page, account.email);
  await open('/');
  await overview.waitFor();
  await say('WORKS', 'You are signed in. The account is real and saved in the database.');
  await say('REAL DATA', '1 of 14, Overview: your score, open issues and recent scans. A new workspace starts empty.', 6);

  if (!process.env.SKIP_SCAN) {
    await open('/new-scan');
    await page.getByPlaceholder('https://github.com/owner/repository').fill(REPO);
    await btn('Validate Repository').click();
    await page.getByText('Repository accessible').waitFor();
    await say('REAL DATA', '2 of 14, New Scan: RepoKavach just asked GitHub about this project. Its real branches are in the list.', 6);
    await shot('new-scan');
    await page.locator('main').getByText('Infrastructure as Code').first().waitFor();
    await btn('Start Scan').click();
    await say('SCANNING', 'Four real scanners now read the downloaded code: Semgrep, Bandit, Gitleaks and Trivy. This takes about a minute.', 6);
    await shot('scanning');
    await page.getByText('Scan completed', { exact: true }).waitFor({ timeout: 300_000 });
    await say('REAL DATA', 'Done. This score and these findings come from the scanners.', 7);
    await shot('scan-result');
    await page.getByRole('link', { name: 'View Results' }).click();
    await page.getByText('Findings by severity').waitFor();
    await say('REAL DATA', 'Scan details: every stage, the files with problems, and which policies failed.', 7);
    await shot('scan-details');
  }

  await open('/');
  await page.getByText('Total Repositories').waitFor();
  await say('REAL DATA', 'Back on Overview: the numbers now include your scan.', 6);
  await shot('overview');

  await open('/repositories');
  await page.locator('main .glass-hover').first().waitFor();
  await say('REAL DATA', '3 of 14, Repositories: the GitHub projects you connected. Click one to open it.');
  await shot('repositories');
  await page.locator('main .glass-hover').first().click();
  await page.getByText('Recent commits').waitFor();
  await say('REAL DATA', 'Repository details: branches and commits come live from GitHub.', 6);
  await shot('repository');

  await open('/scan-history');
  await page.locator('main tbody a').first().waitFor();
  await say('REAL DATA', '4 of 14, Scan History: every scan. Search, filter, or export to CSV.');
  await shot('scan-history');

  await open('/vulnerabilities');
  await page.locator('main tbody tr').first().click();
  await say('REAL DATA', '5 of 14, Vulnerabilities: click a finding to see where it is and how to fix it. You can resolve or ignore it.', 7);
  await shot('finding');
  await btn('Close').click();
  await shot('vulnerabilities');

  await open('/remediation');
  await page.locator('main button[aria-expanded], main .glass-panel button').first().waitFor();
  await say('REAL DATA', '6 of 14, Remediation Center: step-by-step fixes, and what is still left to do.', 6);
  await shot('remediation');
  await open('/reports');
  await page.getByText('Report History').first().waitFor();
  const pdf = page.waitForEvent('download');
  await page.locator('main').getByRole('button', { name: /PDF/ }).first().click();
  await say('REAL DATA', `7 of 14, Reports: a PDF was just made and downloaded (${(await pdf).suggestedFilename()}).`, 6);
  if (shots) await (await pdf).saveAs(`${shots}/report.pdf`);
  await shot('reports');
  await open('/pipeline');
  await page.getByRole('button', { name: 'Scan Stages' }).click();
  await page.locator('main button', { hasText: 'Source Analysis' }).click();
  await say('REAL DATA', '8 of 14, Security Pipeline: each scan stage by stage, with the scanner output.', 6);
  await shot('pipeline');
  await open('/policies');
  await page.getByText('Zero Critical Policy').waitFor();
  await say('WORKS', '9 of 14, Policies: these rules decide whether a scan passes. Change them or add your own.', 6);
  await shot('policies');
  await open('/integrations');
  await page.getByRole('heading', { name: /^Jira/ }).waitFor();
  await say('WORKS', '10 of 14, Integrations: connect Slack, email or Jira with your own details. Nothing is connected until you do.', 6);
  await shot('integrations');

  await open('/team');
  await page.locator('main tbody tr').first().waitFor();
  if (await page.getByText('teammate@example.com').count() === 0) {
    await btn('Invite Member').click();
    await page.getByPlaceholder('Jane Cooper').fill('Demo Teammate');
    await page.getByPlaceholder('jane@company.com').fill('teammate@example.com');
    await btn('Send Invite').click();
  }
  await page.locator('tr', { hasText: 'teammate@example.com' }).waitFor();
  await say('WORKS', '11 of 14, Team & Access: invite people and choose what they may do: Admin, Developer or Viewer.', 7);
  await open('/activity');
  await page.locator('main ol li').first().waitFor();
  await say('REAL DATA', '12 of 14, Activity Log: who did what, and when, including the scan you just saw.');
  await shot('activity');

  await open('/settings');
  await page.locator('main input').nth(2).fill('Security Lead');
  await btn('Save Changes').click();
  await page.locator('aside').getByText('Security Lead').waitFor();
  await say('WORKS', '13 of 14, Settings: the job title was just saved. Look at the bottom left.', 6);
  await page.locator('main').getByRole('button', { name: 'Notifications', exact: true }).click();
  await say('WORKS', 'Notifications: choose your alerts. They are sent after scans.');
  await btn('Security').click();
  await say('WORKS', 'Security: turn on two-factor codes or change your password here.');
  await btn('Preferences').click();
  await page.locator('main select').nth(1).selectOption('Local');
  await btn('Save Changes').click();
  await say('WORKS', 'Preferences: table spacing and timezone apply on every page. You can also choose the dark or light theme.');

  await open('/help');
  await say('WORKS', '14 of 14, Help & Docs: guides and common questions, with search.');
  await say('FINISHED', `Your turn: this window is yours to explore. Demo account: ${account.email} / ${account.password}`, 12);
  await page.evaluate(() => document.getElementById('osec-demo')?.remove());
  if (problems.length) throw new Error(`Browser errors: ${problems.join(' | ')}`);
  console.log('TOUR COMPLETE');
  if (!check) await new Promise((resolve) => { browser.on('disconnected', resolve); page.on('close', resolve); });
} catch (err) {
  // Closing the window early is fine.
  if (!page.isClosed() && browser.isConnected()) { console.log('FAILED', err.message); process.exitCode = 1; }
} finally {
  await browser.close();
}
