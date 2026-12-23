// Guided tour of OSEC in a visible Chrome window. Needs the app running.
// Usage: node e2e/demo.mjs          (add --check for a fast, hidden run)
import { chromium } from 'playwright-core';

const check = process.argv.includes('--check');
const base = process.env.BASE_URL ?? 'http://localhost:5180';
const account = { name: 'Demo User', workspace: 'Demo Workspace', email: 'demo@example.com', password: 'osec-demo-2026' };

const browser = await chromium.launch({ channel: 'chrome', headless: check, slowMo: check ? 0 : 350, args: ['--start-maximized'] });
const page = await (await browser.newContext({ viewport: check ? { width: 1440, height: 900 } : null })).newPage();
page.setDefaultTimeout(15_000);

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
    tag.style.color = { WORKS: '#047857', 'SAMPLE DATA': '#b45309' }[kind] ?? '#1d4ed8';
    box.replaceChildren(tag, text);
  }, [kind, text]);
  console.log(`${kind}: ${text}`);
  await page.waitForTimeout(check ? 50 : seconds * 1000);
}
const open = async (path) => { await page.locator(`aside a[href="${path}"]`).click(); await page.locator('main h1').waitFor(); };
const btn = (name) => page.getByRole('button', { name, exact: true });

try {
  await page.goto(`${base}/register`);
  await page.getByLabel('Full name').waitFor();
  await say('WELCOME', 'This is a tour of OSEC. Sit back: it clicks by itself. First, creating a workspace.');
  await page.getByLabel('Full name').fill(account.name);
  await page.getByLabel('Workspace name').fill(account.workspace);
  await page.getByLabel('Work email').fill(account.email);
  await page.getByLabel('Password').fill(account.password);
  await btn('Create workspace').click();
  const overview = page.getByRole('heading', { name: 'Security Overview' });
  const taken = page.getByText('already exists');
  await overview.or(taken).first().waitFor();
  if (await taken.isVisible()) {
    await page.getByRole('link', { name: 'Sign in' }).click();
    await page.getByLabel('Email').fill(account.email);
    await page.getByLabel('Password').fill(account.password);
    await btn('Sign in').click();
    await overview.waitFor();
  }
  await say('WORKS', 'You are signed in. The account is real and saved in the database.');
  await say('SAMPLE DATA', '1 of 14, Overview: your security score, open issues and recent scans. These numbers are examples for now.', 7);

  await open('/new-scan');
  await page.getByPlaceholder('https://github.com/osec-labs/api-gateway').fill('https://github.com/osec-labs/api-gateway');
  await btn('Validate Repository').click();
  await page.getByText('Repository accessible').waitFor();
  await say('SAMPLE DATA', '2 of 14, New Scan: paste a GitHub link, validate it, choose the checks, then Start Scan.', 7);
  await btn('Start Scan').click();
  await say('SAMPLE DATA', 'This progress is only an animation today. Real scanners arrive in phase 6.', 4);
  await page.getByText('Scan completed successfully').waitFor();

  await open('/repositories');
  await say('SAMPLE DATA', '3 of 14, Repositories: the GitHub projects OSEC watches. Click one to open it.');
  await page.locator('main .glass-hover').first().click();
  await page.getByText('Recent commits').waitFor();
  await say('SAMPLE DATA', 'Repository details: score, branches, commits, scans and open problems for one project.', 6);

  await open('/scan-history');
  await say('SAMPLE DATA', '4 of 14, Scan History: every past scan. Search, or filter by status and date.');
  await page.locator('main tbody a').first().click();
  await page.getByText('Findings by severity').waitFor();
  await say('SAMPLE DATA', 'Scan details: the files with problems, and what to do about them.', 6);

  await open('/vulnerabilities');
  await say('SAMPLE DATA', '5 of 14, Vulnerabilities: every problem found, from Critical to Low.');
  await page.locator('main tbody tr').first().click();
  await say('SAMPLE DATA', 'Click a finding to see where it is, why it matters and how to fix it.', 6);
  await btn('Close').click();

  await open('/remediation');
  await say('SAMPLE DATA', '6 of 14, Remediation Center: step-by-step fixes, and what is still left to do.', 6);
  await open('/reports');
  await say('SAMPLE DATA', '7 of 14, Reports: PDF and CSV summaries to share. Downloads come in phase 7.', 6);
  await open('/pipeline');
  await page.locator('main button', { hasText: 'Security Analysis' }).click();
  await say('SAMPLE DATA', '8 of 14, Security Pipeline: click a stage to see why it passed or failed.', 6);
  await open('/policies');
  await say('SAMPLE DATA', '9 of 14, Policies: your rules, such as "fail if there is any critical issue". Switch them on or off.', 6);
  await open('/integrations');
  await say('SAMPLE DATA', '10 of 14, Integrations: GitHub, Slack, Jira, email and more. Nothing is really connected yet.', 6);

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
  await say('SAMPLE DATA', '12 of 14, Activity Log: who did what, and when.');

  await open('/settings');
  await page.locator('main input').nth(2).fill('Security Lead');
  await btn('Save Changes').click();
  await page.locator('aside').getByText('Security Lead').waitFor();
  await say('WORKS', '13 of 14, Settings: the job title was just saved. Look at the bottom left.', 6);
  await page.locator('main').getByRole('button', { name: 'Notifications', exact: true }).click();
  await say('WORKS', 'Notifications: choose your alerts. Choices are saved; the alerts themselves come in phase 8.');
  await btn('Security').click();
  await say('WORKS', 'Security: turn on two-factor codes or change your password here.');
  await btn('Preferences').click();
  await say('SAVED ONLY', 'Preferences: layout and timezone are saved, but change nothing on screen until phase 9.');

  await open('/help');
  await say('WORKS', '14 of 14, Help & Docs: guides and common questions, with search.');
  await say('FINISHED', `Your turn: this window is yours to explore. Demo account: ${account.email} / ${account.password}`, 12);
  await page.evaluate(() => document.getElementById('osec-demo')?.remove());
  console.log('TOUR COMPLETE');
  if (!check) await new Promise((resolve) => { browser.on('disconnected', resolve); page.on('close', resolve); });
} catch (err) {
  // Closing the window early is fine.
  if (!page.isClosed() && browser.isConnected()) { console.log('FAILED', err.message); process.exitCode = 1; }
} finally {
  await browser.close();
}
