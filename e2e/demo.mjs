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
  await say('SAMPLE DATA', 'Overview: your security score, open issues and recent scans. These numbers are examples for now.', 6);

  await open('/repositories');
  await say('SAMPLE DATA', 'Repositories: the GitHub projects OSEC watches. "Add Repository" will connect yours in phase 5.', 6);
  await open('/new-scan');
  await page.getByPlaceholder('https://github.com/osec-labs/api-gateway').fill('https://github.com/osec-labs/api-gateway');
  await btn('Validate Repository').click();
  await page.getByText('Repository accessible').waitFor();
  await say('SAMPLE DATA', 'New Scan: paste a GitHub link, validate it, choose the checks, then Start Scan.', 6);
  await btn('Start Scan').click();
  await say('SAMPLE DATA', 'This progress is only an animation today. Real scanners arrive in phase 6.', 4);
  await page.getByText('Scan completed successfully').waitFor();
  await open('/vulnerabilities');
  await page.locator('main tbody tr').first().click();
  await say('SAMPLE DATA', 'Vulnerabilities: click a finding to see where it is, why it matters and how to fix it.', 6);
  await btn('Close').click();
  await open('/remediation');
  await say('SAMPLE DATA', 'Remediation Center: step-by-step fixes, and what is still left to do.');
  await open('/pipeline');
  await say('SAMPLE DATA', 'Security Pipeline: each stage of a scan, and where it was stopped.');
  await open('/policies');
  await say('SAMPLE DATA', 'Policies: your rules, such as "fail if there is any critical issue".');
  await open('/reports');
  await say('SAMPLE DATA', 'Reports: PDF and CSV summaries to share. Downloads come in phase 7.');

  await open('/team');
  if (await page.getByText('teammate@example.com').count() === 0) {
    await btn('Invite Member').click();
    await page.getByPlaceholder('Jane Cooper').fill('Demo Teammate');
    await page.getByPlaceholder('jane@company.com').fill('teammate@example.com');
    await btn('Send Invite').click();
  }
  await page.locator('tr', { hasText: 'teammate@example.com' }).waitFor();
  await say('WORKS', 'Team & Access: invite people and choose what they may do: Admin, Developer or Viewer.', 6);
  await open('/settings');
  await page.locator('main input').nth(2).fill('Security Lead');
  await btn('Save Changes').click();
  await page.locator('aside').getByText('Security Lead').waitFor();
  await say('WORKS', 'Settings: the job title was just saved. Look at the bottom left.');
  await btn('Security').click();
  await say('WORKS', 'Security: turn on two-factor codes or change your password here.');
  await open('/help');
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
