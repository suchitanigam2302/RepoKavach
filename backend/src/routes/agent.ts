import { Router, type Request } from 'express';
import { z } from 'zod';
import { env } from '../config/env.js';
import { limitByUser, requireAuth } from '../middleware/auth.js';
import { AgentAction, AgentConversation } from '../models/index.js';
import { decide, findConversation, presentAction, presentConversation, retry, sendMessage, startConversation, type Actor } from '../services/agent.js';
import { agentTools, mayUse } from '../services/agentTools.js';
import { notFound } from '../utils/errors.js';
import { objectId, pagination, parse } from '../utils/validate.js';

export const agent = Router();
agent.use(requireAuth);
const limit = limitByUser(env.NODE_ENV === 'test' ? 1000 : 60); // each message costs money at Google

/** The agent calls this same server with the user's own token, so it can never do more than the user. */
const actorOf = (req: Request): Actor => {
  const host = (req.socket.localAddress ?? '127.0.0.1').replace(/^::ffff:/, '');
  const { workspace, user, role } = req.auth!;
  return { workspace, user, role, base: `http://${host.includes(':') ? `[${host}]` : host}:${req.socket.localPort}`, authorization: req.get('authorization')! };
};
const idOf = (req: Request) => parse(z.object({ id: objectId }), req.params).id;
const message = z.object({ message: z.string().trim().min(1, 'Write a message').max(4000) });

agent.get('/', (req, res) => {
  res.json({
    enabled: Boolean(env.GEMINI_API_KEY), model: env.GEMINI_MODEL,
    tools: Object.entries(agentTools).map(([name, t]) => ({ name, label: t.label, sensitive: Boolean(t.confirm), allowed: mayUse(req.auth!.role, t) })),
  });
});

agent.get('/conversations', async (req, res) => {
  const { workspace, user } = req.auth!;
  const items = await AgentConversation.find({ workspace, user }).select('title updatedAt').sort({ updatedAt: -1 }).limit(100).lean();
  res.json(items.map((c) => ({ id: String(c._id), title: c.title, updatedAt: c.updatedAt })));
});

agent.post('/conversations', limit, async (req, res) => {
  res.status(202).json(await presentConversation(await startConversation(parse(message, req.body).message, actorOf(req))));
});

agent.get('/conversations/:id', async (req, res) => { res.json(await presentConversation(await findConversation(idOf(req), req.auth!))); });

agent.post('/conversations/:id/messages', limit, async (req, res) => {
  res.status(202).json(await presentConversation(await sendMessage(idOf(req), parse(message, req.body).message, actorOf(req))));
});

agent.post('/conversations/:id/retry', limit, async (req, res) => { res.status(202).json(await presentConversation(await retry(idOf(req), actorOf(req)))); });

/** The action log stays, so that what the agent did can still be checked. */
agent.delete('/conversations/:id', async (req, res) => {
  const { workspace, user } = req.auth!;
  const deleted = await AgentConversation.findOneAndDelete({ _id: idOf(req), workspace, user }).lean();
  if (!deleted) throw notFound('Conversation');
  await AgentAction.updateMany({ conversation: deleted._id, status: { $in: ['awaiting', 'approved'] } }, { $set: { status: 'declined', error: 'The conversation was deleted.', decidedAt: new Date() } });
  res.status(204).end();
});

/** Admins see the actions of everyone in the workspace, others only their own. */
agent.get('/actions', async (req, res) => {
  const f = parse(pagination, req.query);
  const { workspace, user, role } = req.auth!;
  const where = { workspace, ...(role !== 'Admin' && { user }) };
  const [items, total] = await Promise.all([AgentAction.find(where).sort({ _id: -1 }).skip((f.page - 1) * f.limit).limit(f.limit).lean(), AgentAction.countDocuments(where)]);
  res.json({ items: items.map((a) => presentAction(a, !a.user.equals(user))), total });
});

agent.post('/actions/:id/decision', async (req, res) => {
  const { approve } = parse(z.object({ approve: z.boolean() }), req.body);
  res.status(202).json(await presentConversation(await decide(idOf(req), approve, actorOf(req))));
});
