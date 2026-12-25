import type { Express } from 'express';
import { Types } from 'mongoose';
import request from 'supertest';
import { testOutbox } from '../src/services/mailer.js';

export const password = 'correct horse 1';
const url = (p: string) => `/api/v1${p}`;
let n = 0;

/** People who use the API, each with their own organization unless they were invited. */
export function clients(app: Express) {
  const as = (body: { accessToken: string; user: { id: string; email: string; workspace: { id: string }; organization: { id: string } } }) => {
    const call = (method: 'get' | 'post' | 'put' | 'patch' | 'delete') => (p: string, b?: object, headers: Record<string, string> = {}) =>
      request(app)[method](url(p)).set({ Authorization: `Bearer ${body.accessToken}`, ...headers }).send(b);
    return {
      token: body.accessToken, id: new Types.ObjectId(body.user.id), email: body.user.email, workspace: new Types.ObjectId(body.user.workspace.id), organization: new Types.ObjectId(body.user.organization.id),
      get: call('get'), post: call('post'), put: call('put'), patch: call('patch'), del: call('delete'),
    };
  };
  const linkFor = (email: string) => /accept-invite#(\S+)/.exec(testOutbox.filter((m) => m.to === email).at(-1)!.text)![1]!;
  const register = async (organization = 'Company', workspace = 'Main') =>
    as((await request(app).post(url('/auth/register')).send({ name: `Person ${++n}`, email: `person${n}@example.com`, password, organization, workspace }).expect(201)).body);
  const accept = async (email: string) => as((await request(app).post(url('/auth/invite/accept')).send({ token: linkFor(email), name: 'Invited', password }).expect(201)).body);
  type Client = ReturnType<typeof as>;
  const invite = async (by: Client, values: object = {}, email = `person${++n}@example.com`) => {
    await by.post('/organization/invites', { name: 'Invited', email, workspace: String(by.workspace), role: 'Developer', ...values }).expect(201);
    return accept(email);
  };
  const login = (email: string, more: object = {}) => request(app).post(url('/auth/login')).send({ email, password, ...more });
  return { as, register, accept, invite, login, linkFor };
}
export type Client = Awaited<ReturnType<ReturnType<typeof clients>['register']>>;
