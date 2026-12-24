import type { Types } from 'mongoose';
import { z } from 'zod';
import { logger } from '../config/logger.js';
import { Finding, Integration } from '../models/index.js';
import { decrypt } from '../utils/crypto.js';
import { badRequest } from '../utils/errors.js';
import { sendMail } from './mailer.js';

/** Hosts are fixed to each provider, so a setting can never point RepoKavach at an internal address. */
export const settingsSchemas = {
  slack: z.object({ webhookUrl: z.string().trim().regex(/^https:\/\/hooks\.slack\.com\/services\/[\w/]+$/, 'Enter a Slack webhook link (https://hooks.slack.com/services/…)') }),
  email: z.object({ recipients: z.string().trim().transform((v) => v.split(/[,;\s]+/).filter(Boolean)).pipe(z.array(z.email('Enter valid email addresses')).min(1).max(20)).transform((v) => v.join(', ')) }),
  jira: z.object({
    site: z.string().trim().toLowerCase().regex(/^[a-z0-9-]+\.atlassian\.net$/, 'Enter your site as name.atlassian.net'),
    email: z.email(), apiToken: z.string().trim().min(10).max(500), project: z.string().trim().toUpperCase().regex(/^[A-Z][A-Z0-9_]{1,20}$/, 'Enter a project key such as SEC'),
  }),
};
export type Kind = keyof typeof settingsSchemas;
export const secretFields: Record<Kind, string[]> = { slack: ['webhookUrl'], email: [], jira: ['apiToken'] };

async function call(url: string, body?: object, auth?: string) {
  const res = await fetch(url, {
    method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(10_000),
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(auth && { Authorization: auth }) }, ...(body && { body: JSON.stringify(body) }),
  });
  if (!res.ok) throw new Error(`The service answered with ${res.status}`);
}
const jiraAuth = (s: Record<string, string>) => `Basic ${Buffer.from(`${s.email}:${s.apiToken}`).toString('base64')}`;

/** Really contacts the service. Connecting fails if this does. */
export async function testIntegration(kind: Kind, s: Record<string, string>) {
  try {
    if (kind === 'slack') await call(s.webhookUrl!, { text: 'RepoKavach is connected. Scan alerts will appear here.' });
    else if (kind === 'jira') await call(`https://${s.site}/rest/api/3/project/${s.project}`, undefined, jiraAuth(s));
    else if (!(await sendMail({ to: s.recipients!, subject: 'RepoKavach is connected', text: 'Scan alerts will be sent to this address.' }))) throw new Error('The email could not be sent');
  } catch (err) {
    throw badRequest(`Could not connect: ${(err as Error).message}. Check the details and try again.`);
  }
}

export async function alertIntegrations(workspace: Types.ObjectId, alert: { scanId: Types.ObjectId; title: string; text: string; important: boolean }) {
  const active = await Integration.find({ workspace, connected: true }).select('+secrets').lean();
  for (const i of active) {
    const s: Record<string, string> = { ...(i.settings as unknown as Record<string, string>), ...(i.secrets ? JSON.parse(decrypt(i.secrets)) : {}) };
    try {
      if (i.kind === 'slack') await call(s.webhookUrl!, { text: `*${alert.title}*\n${alert.text}` });
      else if (i.kind === 'email' && alert.important) await sendMail({ to: s.recipients!, subject: `RepoKavach: ${alert.title}`, text: alert.text });
      else if (i.kind === 'jira') {
        const news = await Finding.find({ firstScan: alert.scanId, severity: 'critical', status: 'open' }).limit(10).lean();
        for (const f of news) {
          await call(`https://${s.site}/rest/api/3/issue`, { fields: {
            project: { key: s.project }, issuetype: { name: 'Task' }, summary: `[RepoKavach] ${f.title}`.slice(0, 250),
            description: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: `${f.file}${f.line ? `:${f.line}` : ''}\n${f.description || f.title}\n\nFix: ${f.remediation?.suggestedFix || 'See RepoKavach'}`.slice(0, 5000) }] }] },
          } }, jiraAuth(s));
        }
      }
    } catch (err) {
      logger.error({ err, kind: i.kind }, 'Integration alert failed');
    }
  }
}
