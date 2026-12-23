/** Runs MongoDB without Docker, on this computer only. Data is kept in backend/.localdb. */
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { MongoMemoryServer } from 'mongodb-memory-server-core';

const dbPath = path.resolve('.localdb');
await mkdir(dbPath, { recursive: true });
const mongo = await MongoMemoryServer.create({
  binary: { version: '8.0.4', downloadDir: path.resolve('node_modules/.cache/mongodb') },
  instance: { dbPath, port: Number(process.env.LOCAL_DB_PORT ?? 27017), ip: '127.0.0.1', storageEngine: 'wiredTiger' },
});
console.log(`MongoDB ready: ${mongo.getUri('osec')}`);
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    await mongo.stop({ doCleanup: false });
    process.exit(0);
  });
}
