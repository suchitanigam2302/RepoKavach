import type { Types } from 'mongoose';
import { z } from 'zod';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { Finding, Integration } from '../models/index.js';
import { engineInfo } from '../scanners/docker.js';
import { decrypt, sameText } from '../utils/crypto.js';
import { badRequest } from '../utils/errors.js';
import { sendMail } from './mailer.js';

/** Hosts are fixed to each provider, so a setting can never point RepoKavach at an internal address. */
const required = (message: string) => z.string(message).trim();
export const settingsSchemas = {
  docker: z.object({ accessKey: required('Enter the Docker access key of this server').min(1, 'Enter the Docker access key of this server').max(200, 'That access key is too long') }),
  slack: z.object({ webhookUrl: required('Enter the Slack webhook link').regex(/^https:\/\/hooks\.slack\.com\/services\/[\w/]+$/, 'Enter a Slack webhook link (https://hooks.slack.com/services/…)') }),
  email: z.object({ recipients: required('Enter at least one email address').transform((v) => v.split(/[,;\s]+/).filter(Boolean)).pipe(z.array(z.email('Enter valid email addresses')).min(1, 'Enter at least one email address').max(20, 'Enter at most 20 email addresses')).transform((v) => v.join(', ')) }),
  jira: z.object({
    site: required('Enter your site as name.atlassian.net').toLowerCase().regex(/^[a-z0-9-]+\.atlassian\.net$/, 'Enter your site as name.atlassian.net'),
    email: required('Enter the account email').pipe(z.email('Enter a valid account email')),
    apiToken: required('Enter the API token').min(10, 'That API token is too short').max(500, 'That API token is too long'),
    project: required('Enter a project key such as SEC').toUpperCase().regex(/^[A-Z][A-Z0-9_]{1,20}$/, 'Enter a project key such as SEC'),
  }),
};
export type Kind = keyof typeof settingsSchemas;
export const secretFields: Record<Kind, string[]> = { docker: ['accessKey'], slack: ['webhookUrl'], email: [], jira: ['apiToken'] };

/** The saved secrets of an integration. None if ENCRYPTION_KEY has changed since, so they must be entered again. */
export function savedSecrets(secrets?: string | null): Record<string, string> {
  try { return secrets ? JSON.parse(decrypt(secrets)) : {}; } catch { return {}; }
}

/** Whether this is the key of the person who runs the server, see services/docker.ts. */
export const isDockerKey = (key?: string) => Boolean(env.DOCKER_ACCESS_KEY && key) && sameText(key!, env.DOCKER_ACCESS_KEY);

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
    if (kind === 'docker') {
      if (!env.DOCKER_ACCESS_KEY) throw new Error('Docker access is not set up on this server');
      if (!isDockerKey(s.accessKey)) throw new Error('This is not the Docker access key of this server');
      await engineInfo();
    } else if (kind === 'slack') await call(s.webhookUrl!, { text: 'RepoKavach is connected. Scan alerts will appear here.' });
    else if (kind === 'jira') await call(`https://${s.site}/rest/api/3/project/${s.project}`, undefined, jiraAuth(s));
    else if (!(await sendMail({ to: s.recipients!, subject: 'RepoKavach is connected', text: 'Scan alerts will be sent to this address.' }))) throw new Error('The email could not be sent');
  } catch (err) {
    throw badRequest(`Could not connect: ${(err as Error).message.replace(/\.$/, '')}. Check the details and try again.`);
  }
}

export async function alertIntegrations(workspace: Types.ObjectId, alert: { scanId?: Types.ObjectId; title: string; text: string; important: boolean }) {
  const active = await Integration.find({ workspace, connected: true }).select('+secrets').lean();
  for (const i of active) {
    const s: Record<string, string> = { ...(i.settings as unknown as Record<string, string>), ...savedSecrets(i.secrets) };
    try {
      if (i.kind === 'slack') await call(s.webhookUrl!, { text: `*${alert.title}*\n${alert.text}` });
      else if (i.kind === 'email' && alert.important) await sendMail({ to: s.recipients!, subject: `RepoKavach: ${alert.title}`, text: alert.text });
      else if (i.kind === 'jira' && alert.scanId) {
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
