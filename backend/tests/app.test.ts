import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { useTestDb } from './db.js';

describe('API foundation', () => {
  useTestDb();
  const app = createApp();

  it('reports healthy with secure headers', async () => {
    const res = await request(app).get('/api/v1/health').expect(200);
    expect(res.body).toEqual({ status: 'ok', database: true, connection: 'connected', since: expect.any(String), lastOutage: null });
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('only allows the RepoKavach frontend origin', async () => {
    const res = await request(app).get('/api/v1/health').set('Origin', 'https://evil.example');
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:5173');
  });

  it('returns JSON errors for unknown routes, bad JSON and oversized bodies', async () => {
    const missing = await request(app).get('/api/v1/nope').expect(404);
    expect(missing.body.error.code).toBe('not_found');
    await request(app).post('/api/v1/health').type('json').send('{bad').expect(400);
    await request(app).post('/api/v1/health').send({ a: 'x'.repeat(200_000) }).expect(413);
  });

  it('limits request rate', async () => {
    const limited = createApp({ requestsPerMinute: 2 });
    await request(limited).get('/api/v1/me').expect(401);
    await request(limited).get('/api/v1/me').expect(401);
    const res = await request(limited).get('/api/v1/me').expect(429);
    await request(limited).get('/api/v1/health').expect(200); // open pages rely on it
    expect(res.body.error.code).toBe('rate_limited');
  });
});
