import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { afterAll, beforeAll, inject } from 'vitest';
import { connectDb, disconnectDb } from '../src/config/db.js';
import '../src/models/index.js';

export function useTestDb() {
  beforeAll(() => connectDb(`${inject('mongoUri')}test-${randomUUID()}`));
  afterAll(async () => {
    await mongoose.connection.dropDatabase();
    await disconnectDb();
  });
}
