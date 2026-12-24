import path from 'node:path';
import { config } from 'dotenv';
import { z } from 'zod';

config({ path: [path.resolve('.env'), path.resolve('../.env')], quiet: true });

const hexKey = z.string().regex(/^[0-9a-f]{64}$/i, 'must be 64 hex characters');

const result = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    HOST: z.string().default('127.0.0.1'), // set 0.0.0.0 to accept other computers
    PORT: z.coerce.number().int().positive().default(4000),
    APP_URL: z.url().default('http://localhost:5173'),
    MONGO_URI: z.string().startsWith('mongodb'),
    JWT_ACCESS_SECRET: hexKey,
    ENCRYPTION_KEY: hexKey,
    SCANNER_DIR: z.string().default(''), // empty = this server does not run scans
    SCANNER_IMAGE: z.string().default(''), // empty = scanners run directly on this computer
    SMTP_URL: z.string().default('') /* empty = print emails to the console */,
    MAIL_FROM: z.string().default('RepoKavach <no-reply@osec.local>'),
  })
  .safeParse(process.env);

// Names the bad settings without printing their values.
if (!result.success) throw new Error(`Invalid environment settings:\n${z.prettifyError(result.error)}`);

export const env = result.data;
