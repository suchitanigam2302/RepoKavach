import { promisify } from 'node:util';
import { gunzip, gzip } from 'node:zlib';
import type { Types } from 'mongoose';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { Finding, Membership, Notification, Repository, ThreatFeed, User } from '../models/index.js';
import { isActive } from '../models/shared.js';
import { acrossOrganizations, inOrganization } from '../models/tenant.js';
import { logActivity } from './activity.js';
import { alertIntegrations } from './integrations.js';
import { sendMail } from './mailer.js';
import { isUnshared, logName } from './visibility.js';

/**
 * Which vulnerabilities are attacked in the real world: CISA's list of known exploited vulnerabilities (KEV), and FIRST's daily estimate
 * of the chance of attacks (EPSS). The workers download both lists as a whole, so nobody learns which vulnerabilities our users have.
 */
export interface Threat { exploited: boolean; since?: string; epss?: number }
type FeedId = 'kev' | 'epss';
type Entries = [cve: string, value: string | number][];

const unzip = promisify(gunzip);
const zip = promisify(gzip);
const MAX_BYTES = 60 * 1024 * 1024;
const FRESH_MS = 12 * 3_600_000;
const RETRY_MS = 3_600_000;
const isCve = (text: string) => /^CVE-\d{4}-\d{4,}$/.test(text);

/** Each list must have at least this many entries. A shorter one is broken, and would turn warnings off. */
const feeds: Record<FeedId, { url: string; atLeast: number; read(file: Buffer): Promise<Entries> }> = {
  kev: {
    url: 'https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json', atLeast: 1000,
    read: async (file) => (JSON.parse(file.toString('utf8')) as { vulnerabilities: { cveID: string; dateAdded: string }[] }).vulnerabilities.filter((v) => isCve(v.cveID)).map((v) => [v.cveID, v.dateAdded]),
  },
  epss: {
    url: 'https://epss.empiricalsecurity.com/epss_scores-current.csv.gz', atLeast: 50_000,
    // Two thirds of all vulnerabilities are below 1 %. They are left out, which says the same.
    read: async (file) => (await unzip(file, { maxOutputLength: MAX_BYTES })).toString('utf8').split('\n').map((line): [string, number] => { const [cve = '', score] = line.split(','); return [cve, Math.round(Number(score) * 100) / 100]; }).filter(([cve, score]) => isCve(cve) && score >= 0.01 && score <= 1),
  },
};

async function download(url: string) {
  const res = await fetch(url, { signal: AbortSignal.timeout(120_000), headers: { 'User-Agent': 'RepoKavach' } });
  if (!res.ok || !res.body) throw new Error(`The server of the list answered with ${res.status}`);
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of res.body as unknown as AsyncIterable<Uint8Array>) {
    if ((size += part.length) > MAX_BYTES) throw new Error('The list is larger than expected');
    parts.push(part);
  }
  return Buffer.concat(parts);
}

/** Downloads the lists that are old, then looks at every known vulnerability again. True: something was updated. */
export async function refreshThreats(now = new Date()): Promise<boolean> {
  let updated = false;
  for (const id of Object.keys(feeds) as FeedId[]) {
    const known = await ThreatFeed.findById(id).lean();
    if (known?.checkedAt && now.getTime() - known.checkedAt.getTime() < (known.error ? RETRY_MS : FRESH_MS)) continue;
    try {
      const entries = await feeds[id].read(await download(feeds[id].url));
      if (entries.length < feeds[id].atLeast) throw new Error(`The list has only ${entries.length} entries`);
      await ThreatFeed.updateOne({ _id: id }, { $set: { data: await zip(JSON.stringify(entries)), count: entries.length, updatedAt: now, checkedAt: now }, $unset: { error: 1 } }, { upsert: true, timestamps: false });
      updated = true;
    } catch (err) {
      logger.warn({ err, feed: id }, 'Could not update the list of attacks. The last one stays in use');
      await ThreatFeed.updateOne({ _id: id }, { $set: { checkedAt: now, error: (err as Error).message.slice(0, 300) } }, { upsert: true });
    }
  }
  if (updated) await applyThreats();
  return updated;
}

/** The lists as this process last read them. */
const loaded = new Map<FeedId, { at: number; entries: Map<string, string | number> }>();

async function entriesOf(id: FeedId) {
  const at = (await ThreatFeed.findById(id).select('updatedAt').lean())?.updatedAt?.getTime();
  if (!at) return null;
  if (loaded.get(id)?.at !== at) {
    const data = (await ThreatFeed.findById(id).select('+data'))?.data; // not lean, so that it is a Buffer
    if (!data) return null;
    loaded.set(id, { at, entries: new Map(JSON.parse((await unzip(data, { maxOutputLength: MAX_BYTES })).toString('utf8')) as Entries) });
  }
  return loaded.get(id)!.entries;
}

/** What is known about these vulnerabilities. Null: no list has been downloaded yet, so nothing can be said. */
export async function lookupThreats(cves: Iterable<string>): Promise<Map<string, Threat> | null> {
  const [kev, epss] = [await entriesOf('kev'), await entriesOf('epss')];
  if (!kev) return null;
  return new Map([...new Set(cves)].map((cve) => {
    const since = kev.get(cve) as string | undefined;
    const score = epss?.get(cve) as number | undefined;
    return [cve, { exploited: since !== undefined, ...(since && { since }), ...(score && { epss: score }) }];
  }));
}

/** Brings stored findings up to date with the lists, and tells people if one of theirs is attacked now. */
async function applyThreats() {
  await acrossOrganizations(async () => {
    const stored = await Finding.aggregate<{ _id: { cve: string; exploited?: boolean; since?: string; epss?: number } }>([
      { $match: { cve: { $exists: true } } }, { $group: { _id: { cve: '$cve', exploited: '$threat.exploited', since: '$threat.since', epss: '$threat.epss' } } },
    ]);
    const threats = await lookupThreats(stored.map((s) => s._id.cve));
    if (!threats) return;
    const changed = new Set(stored.filter(({ _id: s }) => { const t = threats.get(s.cve)!; return t.exploited !== s.exploited || t.since !== s.since || t.epss !== s.epss; }).map((s) => s._id.cve));
    const attacked = [...changed].filter((cve) => threats.get(cve)!.exploited);
    const news = await Finding.find({ cve: { $in: attacked }, status: 'open', 'threat.exploited': { $ne: true } }).select('organization workspace repository cve').lean();
    for (const cve of changed) await Finding.updateMany({ cve }, { $set: { threat: threats.get(cve)! } }, { timestamps: false });
    for (const repository of new Set(news.map((f) => String(f.repository)))) {
      const own = news.filter((f) => String(f.repository) === repository);
      await inOrganization(own[0]!.organization, () => announceAttacks(own[0]!.workspace, own[0]!.repository, own.map((f) => f.cve!)))
        .catch((err) => logger.error({ err, repository }, 'Could not announce attacked vulnerabilities'));
    }
  });
}

async function announceAttacks(workspace: Types.ObjectId, id: Types.ObjectId, found: string[]) {
  const repository = await Repository.findById(id).lean();
  if (!repository) return;
  const cves = [...new Set(found)].sort();
  const title = 'Known vulnerabilities are being attacked';
  const message = `${repository.owner}/${repository.name} has ${cves.length === 1 ? 'an open vulnerability' : `${cves.length} open vulnerabilities`} on CISA's list of known exploited vulnerabilities: ${cves.slice(0, 5).join(', ')}${cves.length > 5 ? ` and ${cves.length - 5} more` : ''}. Fix this first.`;
  const link = '/vulnerabilities?attacked=1';
  const members = await Membership.find({ workspace, ...isActive, ...(isUnshared(repository) && { user: repository.githubUser }) }).lean();
  const users = await User.find({ _id: { $in: members.map((m) => m.user) } }).lean();
  await logActivity(workspace, null, { type: 'vulnerability', action: `found ${cves.length} vulnerabilities that are being attacked in`, target: logName(repository) });
  await Notification.insertMany(users.map((u) => ({ workspace, user: u._id, kind: 'critical-vuln' as const, title, message, link })));
  const text = `${message}\n${env.APP_URL}${link}`;
  await Promise.all(users.filter((u) => u.preferences?.notify?.critical).map((u) => sendMail({ to: u.email, subject: `RepoKavach: ${title} (${repository.name})`, text })));
  if (!isUnshared(repository)) await alertIntegrations(workspace, { title, text, important: true });
}

let refreshing = false;
/** Does not make the schedule wait for the downloads. */
export function refreshInBackground() {
  if (!env.THREAT_FEEDS || refreshing) return;
  refreshing = true;
  void refreshThreats().catch((err) => logger.error({ err }, 'Could not update the lists of attacks')).finally(() => { refreshing = false; });
}

/** For the health page. Null: turned off. */
export async function threatStatus() {
  if (!env.THREAT_FEEDS) return null;
  const known = await ThreatFeed.find().lean();
  return (Object.keys(feeds) as FeedId[]).map((id) => { const f = known.find((k) => k._id === id); return { id, updatedAt: f?.updatedAt ?? null, count: f?.count ?? 0, error: Boolean(f?.error) }; });
}
