import { Schema, model } from 'mongoose';
import { ref, text, workspaceRef } from './shared.js';

/** awaiting → approved or declined by the user. approved and running end as done or failed. */
export const actionStatuses = ['awaiting', 'approved', 'running', 'done', 'failed', 'declined'] as const;

/** One chat with the AI agent. Only the person who started it can see it. */
export const AgentConversation = model('AgentConversation', new Schema({
  workspace: workspaceRef,
  user: ref('User'),
  title: text(100),
  /** Everything said and done, as JSON. Gemini needs its own steps back exactly as it sent them. */
  steps: { type: [String], default: [] },
  error: { type: String, default: null }, // why the last answer failed
  run: { type: String, default: null }, // the request that is working on it now
  lockedUntil: { type: Date, default: null }, // a crashed run frees the conversation after this
}, { timestamps: true }).index({ workspace: 1, user: 1, updatedAt: -1 }));

/** Every tool the agent used or asked to use. Kept when the conversation is deleted. */
export const AgentAction = model('AgentAction', new Schema({
  workspace: workspaceRef,
  user: ref('User'),
  userName: text(100),
  conversation: ref('AgentConversation'),
  callId: { type: String, required: true, maxlength: 300 },
  tool: text(128),
  args: { type: Schema.Types.Mixed, default: {} },
  sensitive: { type: Boolean, default: false },
  private: { type: Boolean, default: false }, // the user had repositories nobody else may see: admins get no details
  summary: { type: String, default: '', maxlength: 4000 }, // written by the server, never by the model
  status: { type: String, enum: actionStatuses, required: true },
  result: { type: String, default: '' }, // JSON, what the model was told
  link: { type: String, default: null },
  error: { type: String, default: null },
  decidedAt: Date,
  finishedAt: Date,
}, { timestamps: true, minimize: false })
  .index({ conversation: 1, callId: 1 }, { unique: true })
  .index({ workspace: 1, createdAt: -1 }));
