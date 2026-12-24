import { Schema, model } from 'mongoose';
import { deadlineSchema, ref, text, workspaceRef } from './shared.js';

export const pipelineStages = ['development', 'scanning', 'fixing', 'approval', 'production'] as const;
/** scanning → blocked or approval → production (approved, not released yet) → released. */
export const pipelineStatuses = ['scanning', 'blocked', 'approval', 'production', 'released', 'rejected', 'cancelled'] as const;

const stage = new Schema({
  key: { type: String, enum: pipelineStages, required: true },
  status: { type: String, enum: ['pending', 'running', 'waiting', 'blocked', 'success'], default: 'pending' },
  startedAt: Date,
  finishedAt: Date,
  detail: { type: String, default: '', maxlength: 2000 }, // for a blocked stage: why
}, { _id: false });

/** One change on its way to production. New commits on the branch continue the same pipeline until it is closed. */
export const Pipeline = model('Pipeline', new Schema({
  workspace: workspaceRef,
  repository: ref('Repository'),
  number: { type: Number, required: true },
  trigger: { type: String, enum: ['push', 'pull_request', 'manual'], required: true },
  branch: text(255), // pull/<n>/head for pull requests from forks
  commit: { type: String, required: true, match: /^[0-9a-f]{40}$/ },
  message: { type: String, default: '', maxlength: 300 },
  author: { type: String, default: '', maxlength: 100 },
  pullRequest: Number,
  eventAt: { type: Date, required: true }, // so a late delivery cannot bring back an older commit
  status: { type: String, enum: pipelineStatuses, default: 'scanning' },
  open: { type: Boolean, default: true },
  stages: [stage],
  scan: { type: Schema.Types.ObjectId, ref: 'Scan', default: null }, // the scan of the current commit
  scans: [{ type: Schema.Types.ObjectId, ref: 'Scan' }], // every attempt
  approval: { type: new Schema({ user: ref('User'), name: String, note: { type: String, maxlength: 500 }, at: Date }, { _id: false }), default: null },
  deadline: { type: deadlineSchema, default: null }, // of the latest wait for approval
  events: [new Schema({ at: { type: Date, default: Date.now }, actor: { type: String, default: 'System' }, message: { type: String, maxlength: 2000 } }, { _id: false })],
}, { timestamps: true })
  .index({ workspace: 1, number: 1 }, { unique: true })
  .index({ repository: 1, branch: 1 }, { unique: true, partialFilterExpression: { open: true } })
  .index({ status: 1 }));
