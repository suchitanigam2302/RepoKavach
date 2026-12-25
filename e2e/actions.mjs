// Browser check of what people do with results, using real scans. Needs the app running.
// Usage: node e2e/actions.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright-core';
import { confirmEmail, openPage } from './app.mjs';

const base = process.env.BASE_URL ?? 'http://localhost:5180';
const browser = await chromium.launch({ channel: 'chrome' });
const page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();
page.setDefaultTimeout(12_000);
const problems = [];
page.on('pageerror', (e) => problems.push(e.message));
page.on('console', (m) => { if (m.type() === 'error' && !/status of 4\d\d/.test(m.text())) problems.push(m.text()); });
const step = async (name, fn) => { await fn(); console.log('ok  ', name); };
const btn = (name) => page.getByRole('button', { name, exact: true });
const text = (t) => page.locator('main').getByText(t).first();
const open = (path) => openPage(page, path);
const csv = async (click) => {
  const wait = page.waitForEvent('download');
  await click();
  return fs.readFileSync(await (await wait).path(), 'utf8');
};
const startScan = async (repo) => {
  await open('/new-scan');
  await page.getByPlaceholder('https://github.com/owner/repository').fill(repo);
  await btn('Validate Repository').click();
  await text('Repository accessible').waitFor();
  await btn('Start Scan').click();
};

try {
  await step('new workspace is empty', async () => {
    await page.goto(`${base}/register`);
    await page.getByLabel('Full name').fill('Tester');
    await page.getByLabel('Organization name').fill('Demo Company');
    await page.getByLabel('Workspace name').fill('Actions');
    const email = `actions${Date.now()}@example.com`;
    await page.getByLabel('Work email').fill(email);
    await page.getByLabel('Password').fill('correct horse 1');
    await btn('Create workspace').click();
    await page.locator('main h1').waitFor();
    await confirmEmail(page, email);
    await open('/');
    await text('No scans yet').waitFor();
    for (const [path, message] of [['/repositories', 'No repositories yet'], ['/scan-history', 'No scans found'], ['/pipeline', 'No pipeline runs yet'], ['/reports', 'No scanned repositories']]) {
      await open(path);
      await text(message).waitFor();
    }
  });

  await step('a repository that does not exist is refused', async () => {
    await open('/new-scan');
    await page.getByPlaceholder('https://github.com/owner/repository').fill('https://github.com/octocat/no-such-repository-here');
    await btn('Validate Repository').click();
    await text('no public repository at this address').waitFor();
  });

  await step('a running scan can be cancelled', async () => {
    await startScan('https://github.com/OWASP/NodeGoat');
    await text('Scan in progress').waitFor();
    await btn('Cancel scan').click();
    await text('Scan cancelled').waitFor();
  });

  await step('real scan finishes', async () => {
    await btn('New Scan').click();
    await page.getByPlaceholder('https://github.com/owner/repository').fill('https://github.com/OWASP/NodeGoat');
    await btn('Validate Repository').click();
    await text('Repository accessible').waitFor();
    await page.locator('main select').last().selectOption('deep');
    await btn('Start Scan').click();
    await text('Scan completed').waitFor({ timeout: 180_000 });
  });

  await step('real notifications can be marked as read', async () => {
    await page.reload(); // the list refreshes by itself every 15 seconds
    await page.locator('header').getByLabel('Notifications').click();
    await page.getByText('Scan failed policy checks').waitFor();
    await btn('Mark all read').click();
    await page.locator('button:disabled', { hasText: 'Mark all read' }).waitFor();
    await page.locator('header').getByLabel('Notifications').click();
  });

  await step('ignore needs a reason, then reopen', async () => {
    await open('/vulnerabilities');
    await page.locator('main button', { hasText: 'Fix within 30 days' }).click(); // critical and high need approval instead
    await page.locator('main tbody tr', { hasNotText: /Critical|High/ }).first().click();
    await btn('Ignore Finding').click();
    assert(await btn('Ignore Finding').isDisabled());
    await page.locator('textarea').fill('Checked by the browser test');
    await btn('Ignore Finding').click();
    await page.getByText('Ignored because: Checked by the browser test').waitFor();
    await btn('Reopen').click();
    await btn('Mark as Resolved').click();
    await btn('Reopen').waitFor();
    await btn('Close').click();
  });

  await step('remediation shows the resolved item', async () => {
    await open('/remediation');
    await page.locator('main button', { hasText: 'remediation items' }).nth(5).click();
    await text('1 found').waitFor();
  });

  await step('exports contain the real rows', async () => {
    await open('/scan-history');
    await page.locator('main tbody tr').nth(1).waitFor();
    const scans = await csv(() => page.locator('main').getByRole('button', { name: /Export/ }).click());
    assert(scans.includes('OWASP/NodeGoat') && scans.includes('"cancelled"'));
    await open('/activity');
    await page.locator('main ol li').first().waitFor();
    assert((await csv(() => page.locator('main').getByRole('button', { name: /Export/ }).click())).includes('started a security scan on'));
    await open('/reports');
    await text('NodeGoat').waitFor();
    assert((await csv(() => btn('Export CSV').click())).includes('CVE-2021-23358'));
  });

  await step('policies can be edited, switched off and deleted', async () => {
    await open('/policies');
    await text('Max high: 3').waitFor();
    await page.getByLabel('Edit policy').nth(1).click();
    await page.locator('[role=dialog] input[type=number], .fixed input[type=number]').last().fill('7');
    await page.getByRole('button', { name: /Save/ }).click();
    await text('Max high: 7').waitFor();
    await page.locator('main [role=switch]').first().click();
    await page.locator('main [role=switch][aria-checked=false]').waitFor();
    await page.getByLabel('Delete policy').last().click();
    await btn('Delete').click();
    await text('Stale Dependency Check').waitFor({ state: 'detached' });
  });

  await step('a wrong integration is refused with a clear message', async () => {
    await open('/integrations');
    await btn('Connect').first().click();
    await page.locator('input[type=password]').fill('https://example.com/hook');
    await btn('Connect').last().click();
    await page.getByText('Enter a Slack webhook link').first().waitFor();
    await btn('Cancel').click();
  });

  await step('removing a repository removes its results', async () => {
    await open('/repositories');
    await page.getByLabel('Remove NodeGoat').click();
    await btn('Remove').click();
    await text('No repositories yet').waitFor();
    await open('/scan-history');
    await text('No scans found').waitFor();
  });

  assert.deepEqual(problems, []);
  console.log('ALL PASSED');
} catch (err) {
  await page.screenshot({ path: 'node_modules/.cache/shots/failed.png' });
  console.log('FAILED', err.message, problems);
  process.exitCode = 1;
} finally {
  await browser.close();
}
