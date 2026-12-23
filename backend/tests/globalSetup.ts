import { mkdir, mkdtemp } from 'node:fs/promises';
import path from 'node:path';
import { MongoMemoryServer } from 'mongodb-memory-server-core';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext { mongoUri: string }
}

/** Starts one real, temporary MongoDB. Each test file uses its own database on it. */
export default async function setup(project: TestProject) {
  const cache = path.resolve('node_modules/.cache/mongodb');
  await mkdir(cache, { recursive: true });
  const mongo = await MongoMemoryServer.create({
    binary: { version: '8.0.4', downloadDir: cache },
    instance: { dbPath: await mkdtemp(path.join(cache, 'data-')) },
  });
  project.provide('mongoUri', mongo.getUri());
  return () => mongo.stop({ doCleanup: true, force: true });
}
