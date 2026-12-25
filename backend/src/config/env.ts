import { createPrivateKey } from 'node:crypto';
import path from 'node:path';
import { config } from 'dotenv';
import { z } from 'zod';
import { planIds } from '../models/plans.js';

config({ path: [path.resolve('.env'), path.resolve('../.env')], quiet: true });

const hexKey = z.string().regex(/^[0-9a-f]{64}$/i, 'must be 64 hex characters');

/** Accepts the key file's text, the same on one line with \n, or the file as base64. */
const privateKey = z.string().trim().default('')
  .transform((v) => (!v || v.includes('-----') ? v.replaceAll('\\n', '\n') : Buffer.from(v, 'base64').toString('utf8')))
  .refine((v) => { try { return !v || createPrivateKey(v).asymmetricKeyType === 'rsa'; } catch { return false; } }, 'must be the private key of the GitHub App');

const result = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    HOST: z.string().default('127.0.0.1'), // set 0.0.0.0 to accept other computers
    PORT: z.coerce.number().int().positive().default(4000),
    TRUST_PROXY: z.coerce.number().int().min(0).max(5).default(0), // how many reverse proxies are in front; 0 = none, so forwarded addresses are ignored
    APP_URL: z.url().default('http://localhost:5173'),
    MONGO_URI: z.string().startsWith('mongodb'),
    REDIS_URL: z.string().trim().regex(/^(rediss?:\/\/.+)?$/, 'must start with redis:// or rediss://').default('redis://127.0.0.1:6379'), // empty = background jobs stay queued
    WORKER_QUEUES: z.string().default('scans,reports').transform((v) => [...new Set(v.split(',').map((q) => q.trim()).filter(Boolean))]).pipe(z.array(z.enum(['scans', 'reports'])).min(1)), // what this worker process does
    JWT_ACCESS_SECRET: hexKey,
    ENCRYPTION_KEY: hexKey,
    SCANNER_DIR: z.string().default(''), // empty = this worker does not run scans
    SCANNER_IMAGE: z.string().default(''), // empty = scanners run directly on this computer
    DOCKER_ACCESS_KEY: z.string().trim().refine((v) => !v || v.length >= 24, 'must have at least 24 characters').default(''), // empty = nobody can see this server's Docker
    // The GitHub App for personal accounts and organizations. All five or none; none = only public repositories by link.
    GITHUB_APP_SLUG: z.string().trim().regex(/^[a-z0-9-]*$/i, 'must be the name in the address github.com/apps/…').default(''),
    GITHUB_APP_CLIENT_ID: z.string().trim().default(''),
    GITHUB_APP_CLIENT_SECRET: z.string().trim().default(''),
    GITHUB_APP_PRIVATE_KEY: privateKey,
    GITHUB_APP_WEBHOOK_SECRET: z.string().trim().refine((v) => !v || v.length >= 24, 'must have at least 24 characters').default(''),
    SMTP_URL: z.string().default('') /* empty = print emails to the console */,
    GEMINI_API_KEY: z.string().trim().default(''), // empty = the AI agent is off
    GEMINI_MODEL: z.string().trim().regex(/^[\w.-]+$/).default('gemini-helium'),
    VERIFY_EMAIL: z.enum(['', 'true', 'false']).default(''), // empty = only if SMTP_URL is set, because nobody could confirm otherwise
    DEFAULT_PLAN: z.enum(planIds).default('unlimited'), // of new organizations
    THREAT_FEEDS: z.stringbool().default(true), // the workers download the public lists of CISA and FIRST twice a day
    MAIL_FROM: z.string().default('RepoKavach <no-reply@osec.local>'),
  })
  .refine((v) => new Set([v.GITHUB_APP_SLUG, v.GITHUB_APP_CLIENT_ID, v.GITHUB_APP_CLIENT_SECRET, v.GITHUB_APP_PRIVATE_KEY, v.GITHUB_APP_WEBHOOK_SECRET].map(Boolean)).size === 1, 'Fill in all five GITHUB_APP_ settings, or none of them')
  .safeParse(process.env);

// Names the bad settings without printing their values.
if (!result.success) throw new Error(`Invalid environment settings:\n${z.prettifyError(result.error)}`);

export const env = { ...result.data, VERIFY_EMAIL: result.data.VERIFY_EMAIL ? result.data.VERIFY_EMAIL === 'true' : Boolean(result.data.SMTP_URL) };
