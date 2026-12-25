import express, { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { Scan } from '../models/index.js';
import { requireKey } from '../services/apiKeys.js';
import { ciResult, ciText, gates, startCiScan, type Gate } from '../services/ci.js';
import { ciClient } from '../services/ciClient.js';
import { sarifOf } from '../services/sarif.js';
import { visible } from '../services/visibility.js';
import { badRequest, notFound } from '../utils/errors.js';
import { branchName, commitSha, parse } from '../utils/validate.js';

/** For build servers, with an API key instead of a signed-in person. A key can start scans and read their results, and nothing else. */
export const ci = Router();

ci.get('/client.sh', (_req, res) => { res.type('text/x-shellscript').send(ciClient); }); // the same for everyone, and holds no secret

ci.use(express.urlencoded({ extended: false, limit: '10kb' }), requireKey);

async function answer(req: Request, res: Response, scan: Parameters<typeof ciResult>[0], gate: Gate, status = 200) {
  const result = await ciResult(scan, gate);
  res.status(status);
  if (req.accepts(['json', 'text']) === 'text') res.type('text/plain').send(ciText(result));
  else res.json(result);
}

ci.post('/scans', async (req, res) => {
  const body = parse(z.object({ repository: z.string().regex(/^[\w.-]{1,100}\/[\w.-]{1,100}$/, 'Enter owner/name'), branch: branchName, commit: z.string().toLowerCase().pipe(commitSha) }), req.body ?? {});
  const [owner, name] = body.repository.split('/') as [string, string];
  if (/^\.+$/.test(owner) || /^\.+$/.test(name)) throw badRequest('Enter owner/name');
  await answer(req, res, await startCiScan(req.ci!, { owner, name, branch: body.branch, commit: body.commit }), 'policies', 201);
});

async function findScan(req: Request) {
  const { id } = parse(z.object({ id: z.string().regex(/^SCN-\d{1,9}$/i, 'Invalid scan id') }), req.params);
  const scan = await Scan.findOne({ ...visible(req.ci!), number: Number(id.slice(4)) }).select('-stages').lean();
  if (!scan) throw notFound('Scan');
  return scan;
}

ci.get('/scans/:id', async (req, res) => {
  await answer(req, res, await findScan(req) as Parameters<typeof ciResult>[0], parse(z.object({ gate: z.enum(gates).default('policies') }), req.query).gate);
});

ci.get('/scans/:id/sarif', async (req, res) => {
  res.type('application/sarif+json').send(JSON.stringify(await sarifOf(await findScan(req))));
});
