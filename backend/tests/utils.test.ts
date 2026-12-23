import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { decrypt, encrypt, hashToken, randomToken } from '../src/utils/crypto.js';
import { objectId, parse } from '../src/utils/validate.js';

describe('utilities', () => {
  it('encrypts and decrypts, and rejects altered values', () => {
    const stored = encrypt('token-value');
    expect(stored).not.toContain('token-value');
    expect(encrypt('token-value')).not.toBe(stored);
    expect(decrypt(stored)).toBe('token-value');
    const raw = Buffer.from(stored, 'base64');
    raw[raw.length - 1]! ^= 1;
    expect(() => decrypt(raw.toString('base64'))).toThrow();
  });

  it('hashes tokens consistently', () => {
    const token = randomToken();
    expect(hashToken(token)).toBe(hashToken(token));
    expect(hashToken(token)).not.toContain(token);
  });

  it('rejects query-operator objects where an id is expected', () => {
    expect(() => parse(objectId, { $ne: null })).toThrow('not valid');
  });

  it('hides internal error details from users', async () => {
    const app = express();
    app.get('/', () => { throw new Error('db password is hunter2'); });
    app.use(errorHandler);
    const res = await request(app).get('/').expect(500);
    expect(res.text).not.toContain('hunter2');
  });
});
