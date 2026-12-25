// Browser check of sign-in, settings and team. Needs the app running.
// Usage: node e2e/auth.mjs <backend log file, or http://localhost:8025> <screenshot folder>
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import fs from 'node:fs';
import { chromium } from 'playwright-core';
import { confirmEmail, openPage } from './app.mjs';

const [logFile, shots] = process.argv.slice(2);
const base = process.env.BASE_URL ?? 'http://localhost:5180';
const run = Date.now();
const password = 'correct horse 1';
const admin = `admin${run}@example.com`;
const dev = `dev${run}@example.com`;

const browser = await chromium.launch({ channel: 'chrome' });
const problems = [];
async function newPage() {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  page.setDefaultTimeout(10_000);
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/status of 4\d\d/.test(m.text())) problems.push(`console: ${m.text()}`); });
  return page;
}
const step = async (name, fn) => { await fn(); console.log('ok  ', name); };
async function mailedLink(to, path) {
  for (let i = 0; i < 50; i++) {
    if (logFile.startsWith('http')) {
      const { messages } = await (await fetch(`${logFile}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`)).json();
      for (const { ID } of messages) {
        const link = (await (await fetch(`${logFile}/api/v1/message/${ID}`)).json()).Text.match(/http\S+#\S+/)?.[0];
        if (link?.includes(path)) return link;
      }
      await new Promise((r) => setTimeout(r, 100));
      continue;
    }
    const mail = fs.readFileSync(logFile, 'utf8').split('--- Email to ').filter((m) => m.startsWith(to) && m.includes(path)).at(-1);
    if (mail) return mail.match(/http\S+#\S+/)[0];
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`No email to ${to}`);
}
function totp(secret) {
  const bits = [...secret].map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('');
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const mac = createHmac('sha1', Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)))).update(counter).digest();
  return String((mac.readUInt32BE(mac.at(-1) & 15) & 0x7fffffff) % 1e6).padStart(6, '0');
}

try {
  const page = await newPage();
  const btn = (name) => page.getByRole('button', { name, exact: true });
  const seen = (text) => page.getByText(text).first().waitFor();
  const signIn = async (pw) => { await page.getByLabel('Email').fill(admin); await page.getByLabel('Password').fill(pw); await btn('Sign in').click(); };

  await step('signed-out visitors are sent to sign in', async () => {
    await page.goto(`${base}/settings`);
    await page.waitForURL('**/login');
    await page.screenshot({ path: `${shots}/login.png` });
  });
  await step('register a workspace', async () => {
    await page.goto(`${base}/register`);
    await page.getByLabel('Full name').fill('Test Admin');
    await page.getByLabel('Organization name').fill('Demo Company');
    await page.getByLabel('Workspace name').fill('Test Workspace');
    await page.getByLabel('Work email').fill(admin);
    await page.getByLabel('Password').fill(password);
    await btn('Create workspace').click();
    await page.locator('main h1').waitFor();
    await openPage(page, '/');
    await page.getByRole('heading', { name: 'Security Overview' }).waitFor();
    await page.screenshot({ path: `${shots}/overview.png` });
    if (logFile.startsWith('http')) await confirmEmail(page, admin, logFile);
  });
  await step('stay signed in after reload, nothing kept in web storage', async () => {
    await page.reload();
    await page.getByRole('heading', { name: 'Security Overview' }).waitFor();
    assert.equal(await page.evaluate(() => [...Object.keys(localStorage), ...Object.keys(sessionStorage)].filter((k) => k !== 'repokavach-theme').length), 0);
  });
  await step('every page opens', async () => {
    for (const p of ['new-scan', 'repositories', 'scan-history', 'vulnerabilities', 'remediation', 'reports', 'pipeline', 'policies', 'integrations', 'team', 'activity', 'help', 'settings']) {
      await openPage(page, `/${p}`);
      await page.waitForURL((url) => url.pathname.endsWith(`/${p}`));
    }
  });
  await step('a new account has no notifications', async () => {
    await page.locator('header').getByLabel('Notifications').click();
    await page.getByText('Notifications', { exact: true }).last().waitFor();
    assert.equal(await page.getByRole('button', { name: 'Mark all read' }).isDisabled(), true);
    await page.locator('header').getByLabel('Notifications').click();
  });
  await step('profile and preferences are saved', async () => {
    await page.locator('main input').nth(2).fill('Lead Engineer');
    await btn('Save Changes').click();
    await seen('Profile saved');
    await btn('Preferences').click();
    await page.locator('main select').nth(1).selectOption('CET');
    await btn('Save Changes').click();
    await seen('Preferences saved');
    await page.reload();
    await page.locator('aside').getByText('Lead Engineer').waitFor();
    await btn('Preferences').click();
    assert.equal(await page.locator('main select').nth(1).inputValue(), 'CET');
  });
  let secret, recovery;
  await step('turn on two-factor authentication', async () => {
    await btn('Security').click();
    await page.getByRole('switch').first().click();
    await page.getByLabel('Current password').fill(password);
    await btn('Continue').click();
    secret = await page.locator('form .font-mono').innerText();
    await page.screenshot({ path: `${shots}/2fa.png` });
    await page.getByLabel('Authentication code').fill(totp(secret));
    await btn('Continue').click();
    await page.locator('form pre span').first().waitFor();
    recovery = await page.locator('form pre span').allInnerTexts();
    assert.equal(recovery.length, 8);
    await btn('I saved them').click();
  });
  await step('invite a developer, who joins from the email link', async () => {
    await openPage(page, '/team');
    await btn('Invite Member').click();
    await page.getByPlaceholder('Jane Cooper').fill('Dev Person');
    await page.getByPlaceholder('jane@company.com').fill(dev);
    await btn('Send Invite').click();
    await seen('Invitation sent');
    const other = await newPage();
    await other.goto(await mailedLink(dev, 'accept-invite'));
    await other.getByLabel('Password').fill(password);
    await other.getByRole('button', { name: 'Join workspace' }).click();
    await other.getByRole('heading', { name: 'Security Overview' }).waitFor();
    await other.locator('aside a[href="/team"]').click();
    await other.getByText(admin).waitFor();
    assert.equal(await other.getByRole('button', { name: 'Invite Member' }).count(), 0);
    assert.equal(await other.locator('main table select').first().isDisabled(), true);

    await page.reload();
    const row = page.locator('tr', { hasText: dev });
    await row.getByLabel(/^Role of/).selectOption('Viewer');
    await seen('Role updated');
    await page.screenshot({ path: `${shots}/team.png` });
    await row.getByLabel(/^Remove/).click();
    await btn('Remove').click();
    await seen('Member removed');
    await other.reload();
    await other.waitForURL('**/login');
  });
  await step('log out, then sign in with a recovery code', async () => {
    await page.locator('header').getByRole('button', { name: /Test Admin/ }).click();
    await btn('Log out').click();
    await page.waitForURL('**/login');
    await signIn(password);
    await page.getByLabel('Authentication code').fill(recovery[0]);
    await btn('Sign in').click();
    await page.locator('main h1').waitFor();
  });
  await step('reset a forgotten password', async () => {
    await page.locator('header').getByRole('button', { name: /Test Admin/ }).click();
    await btn('Log out').click();
    await page.getByRole('link', { name: 'Forgot password?' }).click();
    await page.getByRole('heading', { name: 'Forgot password' }).waitFor();
    await page.getByLabel('Email').fill(admin);
    await btn('Send reset link').click();
    await seen('Check your inbox');
    await page.goto(await mailedLink(admin, 'reset-password'));
    await page.getByLabel('New password', { exact: false }).first().fill('a brand new one');
    await page.getByLabel('Repeat new password').fill('a brand new one');
    await btn('Change password').click();
    await page.waitForURL('**/login');
    await signIn(password);
    await seen('Incorrect email or password.');
    await signIn('a brand new one');
    await page.getByLabel('Authentication code').waitFor();
  });
  assert.deepEqual(problems, []);
  console.log('ALL PASSED');
} catch (err) {
  console.log('FAILED', err.message.slice(0, 900), problems);
  for (const [i, ctx] of browser.contexts().entries()) await ctx.pages()[0]?.screenshot({ path: `${shots}/failure-${i}.png` });
  process.exitCode = 1;
} finally {
  await browser.close();
}
