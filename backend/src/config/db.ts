import mongoose from 'mongoose';
import { migrateOrganizations } from '../migrations/organizations.js';
import { logger } from './logger.js';

/** How often the driver checks the server. A closed connection is noticed at once, a server that hangs after two missed checks. */
const HEARTBEAT_MS = 2000;
const FIRST_RETRY_MS = 1000;
const MAX_RETRY_MS = 15_000;

/** The database cannot be reached or is shutting down, as opposed to a mistake in our own code or settings. */
export function databaseGone(error: unknown) {
  const err = error as { name?: string; message?: string; code?: unknown } | null;
  return /^Mongo(ose)?(ServerSelection|Network|NotConnected|PoolClear|TopologyClosed|ClientClosed)/.test(err?.name ?? '')
    || /buffering timed out/.test(err?.message ?? '')
    || [91, 189, 10107, 11600, 11602, 13435, 13436].includes(err?.code as number); // shutting down, or no longer the primary
}

let prepared = false; // connected once, with every index in place
let up = false;
let failed = false; // the first connection needed more than one attempt
let since = new Date();
let lastOutage: { from: Date; to: Date } | null = null;

export const isDbReady = () => prepared && mongoose.connection.readyState === mongoose.ConnectionStates.connected;

/** Notes when the connection is lost or comes back. */
function observe() {
  const now = isDbReady();
  if (now === up) return;
  const at = new Date();
  if (now && failed) {
    lastOutage = { from: since, to: at };
    logger.info({ seconds: Math.round((at.getTime() - since.getTime()) / 1000) }, 'Database connection restored');
  }
  if (!now) logger.error('Database connection lost. Reconnecting.');
  failed = true;
  up = now;
  since = at;
}
for (const event of ['connected', 'reconnected', 'disconnected'] as const) mongoose.connection.on(event, observe);

export function dbStatus() {
  observe();
  return { connection: up ? 'connected' as const : prepared ? 'reconnecting' as const : 'connecting' as const, since, lastOutage };
}

export async function connectDb(uri: string) {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000, connectTimeoutMS: 5000, heartbeatFrequencyMS: HEARTBEAT_MS });
  // Its successor allows jobs without a scan. Both cannot exist together.
  await mongoose.connection.collection('jobs').dropIndex('scan_1').catch((err: { code?: number }) => { if (err.code !== 26 && err.code !== 27) throw err; }); // no such collection or index
  // Build indexes up front: several of them enforce uniqueness. Not init(), which remembers a failure for ever.
  await Promise.all(Object.values(mongoose.models).map((model) => model.createIndexes()));
  await migrateOrganizations(); // before anything is served: records without an organization are invisible
  prepared = true;
  observe();
}

/**
 * Connects when the server starts, and waits longer after every failure while the database cannot be reached. Wrong settings still stop the server.
 * Once connected, the driver reconnects by itself.
 */
export async function connectWithRetry(uri: string) {
  for (let wait = FIRST_RETRY_MS; ; wait = Math.min(wait * 2, MAX_RETRY_MS)) {
    try { return await connectDb(uri); } catch (err) {
      if (!databaseGone(err)) throw err;
      failed = true;
      logger.error({ reason: (err as Error).name, retryInMs: wait }, 'Could not connect to the database');
      await mongoose.disconnect().catch(() => {});
      await new Promise((r) => setTimeout(r, wait));
    }
  }
}

export const disconnectDb = () => mongoose.disconnect();
