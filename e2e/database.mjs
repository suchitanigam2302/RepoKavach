// Shows RepoKavach next to its live database records. Run e2e/demo.mjs once first. Needs the app running.
// Usage: node e2e/database.mjs      (add --check for a fast, hidden run)
import { createRequire } from 'node:module';
import { chromium } from 'playwright-core';

const mongoose = createRequire(new URL('../backend/package.json', import.meta.url))('mongoose');
const check = process.argv.includes('--check');
const base = process.env.BASE_URL ?? 'http://localhost:5180';
const account = { email: 'demo@example.com', password: 'osec-demo-2026' };

await mongoose.connect(process.env.MONGO_URI ?? 'mongodb://127.0.0.1:27017/osec');
const db = mongoose.connection.db;
const browser = await chromium.launch({ channel: 'chrome', headless: check, slowMo: check ? 0 : 300, args: ['--start-maximized'] });
const page = await (await browser.newContext({ viewport: check ? { width: 1500, height: 850 } : null })).newPage();
page.setDefaultTimeout(15_000);
await page.route('**/database-demo', (route) => route.fulfill({ contentType: 'text/html', body: `<!doctype html><title>RepoKavach and its database</title>
<style>*{box-sizing:border-box}body{margin:0;display:flex;height:100vh;overflow:hidden;background:#0b1220;color:#e2e8f0;font:16px/1.5 Inter,system-ui,sans-serif}
#app{flex:0 0 62%;overflow:hidden}iframe{border:0;width:142.86%;height:142.86%;transform:scale(.7);transform-origin:0 0}
#db{flex:1;padding:20px;border-left:3px solid #2563eb;overflow:hidden}h1{font-size:19px;margin:0 0 8px}#note{min-height:100px}
#where{color:#93c5fd;font:600 14px monospace;margin:10px 0}pre{margin:0;font:13px/1.6 Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere}.new{background:#14532d;color:#fff}</style>
<div id="app"><iframe name="osec" src="/login"></iframe></div><div id="db"><h1 id="title"></h1><div id="note"></div><div id="where"></div><pre id="doc"></pre></div>` }));

let previous = {};
/** Explains a step, prints the stored record, and marks lines that changed since the last look at it. */
async function show(title, note, where, doc, seconds = 9) {
  const lines = Object.entries(doc).map(([key, value]) => {
    const text = JSON.stringify(value) ?? 'not set';
    return { text: `${key}: ${text.length > 150 ? `${text.slice(0, 150)}…` : text}`, changed: where in previous && previous[where][key] !== text };
  });
  previous[where] = Object.fromEntries(Object.entries(doc).map(([key, value]) => [key, JSON.stringify(value) ?? 'not set']));
  await page.evaluate(([title, note, where, lines]) => {
    const set = (id, text) => { document.getElementById(id).textContent = text; };
    set('title', title); set('note', note); set('where', where);
    document.getElementById('doc').replaceChildren(...lines.map((line) => Object.assign(document.createElement('div'), { textContent: line.text, className: line.changed ? 'new' : '' })));
  }, [title, note, where, lines]);
  console.log(`${title}${lines.filter((l) => l.changed).map((l) => `\n   changed: ${l.text}`).join('')}`);
  await page.waitForTimeout(check ? 50 : seconds * 1000);
}

let finding;
const findings = db.collection('findings');
const reopen = () => finding && findings.findOne({ _id: finding._id }).then((f) => f.status === 'ignored');
try {
  await page.goto(`${base}/database-demo`);
  const app = page.frameLocator('iframe');
  const btn = (name) => app.getByRole('button', { name, exact: true });
  const open = async (path) => { await app.locator(`aside a[href="${path}"]`).click(); await app.locator('main h1').waitFor(); };
  await app.getByLabel('Email').waitFor();
  const names = (await db.listCollections().toArray()).map((c) => c.name).sort();
  const counts = {};
  for (const name of names) counts[name] = await db.collection(name).countDocuments();
  await show('Left: RepoKavach. Right: its database.', 'The website never touches the database directly. It asks the backend, the backend checks who you are, and then reads or saves in MongoDB. These are the collections and how many records each has.', 'database: osec', counts, 13);

  await app.getByLabel('Email').fill(account.email);
  await app.getByLabel('Password').fill(account.password);
  await btn('Sign in').click();
  await app.getByText('Total Repositories').waitFor();
  const user = await db.collection('users').findOne({ email: account.email });
  const { workspace } = await db.collection('memberships').findOne({ user: user._id });
  await show('1. Signing in', 'The backend found this account by its email. The real password is not stored, only a scrambled version that cannot be turned back.', 'users', { name: user.name, email: user.email, password: `(scrambled, ${user.passwordHash.length} characters)`, createdAt: user.createdAt }, 11);

  await open('/repositories');
  const repo = await db.collection('repositories').findOne({ workspace });
  await app.locator('main .glass-hover').first().waitFor();
  await show('2. A repository', 'Each card on the left is one record. "workspace" says which team owns it, so other teams never see it.', 'repositories', { owner: repo.owner, name: repo.name, defaultBranch: repo.defaultBranch, score: repo.score, lastScanAt: repo.lastScanAt, workspace: repo.workspace }, 11);

  await open('/scan-history');
  await app.locator('main tbody a').first().click();
  await app.getByText('Findings by severity').waitFor();
  const scan = await db.collection('scans').findOne({ workspace }, { sort: { _id: -1 } });
  await show('3. A scan', 'Start Scan creates this record. The backend updates it after every stage, and the page keeps asking for the latest version. That is why you see live progress.', 'scans', { number: scan.number, branch: scan.branch, commit: scan.commit, status: scan.status, score: scan.score, severityCounts: scan.severityCounts, stages: scan.stages.map((s) => s.key).join(', '), findings: `${scan.findings.length} links to records in "findings"` }, 13);

  await open('/vulnerabilities');
  await app.locator('main tbody tr').first().click();
  const pick = async () => (finding ? findings.findOne({ _id: finding._id }) : findings.find({ workspace, severity: 'critical', status: 'open' }).sort({ createdAt: -1, _id: 1 }).limit(1).next());
  finding = await pick();
  const view = (f) => ({ title: f.title, severity: f.severity, scanner: f.scanner, file: f.file, status: f.status, falsePositiveReason: f.falsePositiveReason, updatedAt: f.updatedAt });
  await app.getByText(finding.title).last().waitFor();
  await show('4. A security problem', `One record for each problem. Look at "status": it says open. Now watch what a button click does.`, 'findings', view(finding), 11);
  await btn('Ignore Finding').click();
  await app.locator('textarea').fill('Database demo');
  await btn('Ignore Finding').click();
  await app.getByText('Ignored because: Database demo').waitFor();
  await show('5. The click changed the database', 'I clicked Ignore Finding. The green lines are what just changed in MongoDB.', 'findings', view(await pick()), 12);
  await btn('Reopen').click();
  await btn('Mark as Resolved').waitFor();
  await show('6. And back again', 'I clicked Reopen, so the same record is open again. Nothing was copied; one record was updated.', 'findings', view(await pick()), 10);
  await btn('Close').click();

  await open('/activity');
  await app.locator('main ol li').first().waitFor();
  const last = await db.collection('activities').findOne({ workspace }, { sort: { _id: -1 } });
  await show('7. Everything is logged', 'Those two clicks also added records here. This is the newest one, and it is the top line on the left.', 'activities', { actorName: last.actorName, action: last.action, target: last.target, createdAt: last.createdAt }, 11);
  await show('Finished', 'The data is saved in files on this PC, so it is still there after a restart. The window stays open for you.', 'E:\\osec\\backend\\.localdb', { program: 'MongoDB 8, running on this PC only', address: 'mongodb://127.0.0.1:27017', database: 'osec' }, 5);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/database.png` });
  console.log('DATABASE DEMO COMPLETE');
  if (!check) await new Promise((resolve) => { browser.on('disconnected', resolve); page.on('close', resolve); });
} catch (err) {
  if (!page.isClosed() && browser.isConnected()) {
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/database.png` });
    console.log('FAILED', err.message); process.exitCode = 1;
  }
  if (await reopen()) console.log('Note: the demo finding is still ignored. Reopen it on the Vulnerabilities page.');
} finally {
  await browser.close();
  await mongoose.disconnect();
}
