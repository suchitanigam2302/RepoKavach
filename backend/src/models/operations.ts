import { Schema, model } from 'mongoose';
import { ref, securityEvents, severityCounts, text, workspaceRef } from './shared.js';

export const Integration = model('Integration', new Schema({
  workspace: workspaceRef,
  kind: { type: String, enum: ['github', 'docker', 'github-actions', 'slack', 'email', 'jira'], required: true },
  connected: { type: Boolean, default: false },
  settings: { type: Map, of: String, default: {} }, // shown in the UI
  secrets: { type: String, select: false }, // encrypted JSON, never sent to the browser
}, { timestamps: true }).index({ workspace: 1, kind: 1 }, { unique: true }));

/** Figures are copied in when the report is created, so old reports never change. */
export const Report = model('Report', new Schema({
  workspace: workspaceRef,
  repository: { type: Schema.Types.ObjectId, ref: 'Repository' }, // absent = whole workspace
  name: text(200),
  format: { type: String, enum: ['PDF', 'CSV'], required: true },
  periodStart: { type: Date, required: true },
  periodEnd: { type: Date, required: true },
  repositories: { type: Number, required: true },
  scans: { type: Number, required: true },
  score: { type: Number, default: null },
  severityCounts,
  file: { type: Buffer, required: true, select: false },
  createdBy: ref('User'),
}, { timestamps: true }).index({ workspace: 1, createdAt: -1 }));

export const Notification = model('Notification', new Schema({
  workspace: workspaceRef,
  user: ref('User'),
  kind: { type: String, enum: ['scan-completed', 'scan-failed', 'critical-vuln', 'system'], required: true },
  title: text(200),
  message: text(1000),
  link: { type: String, required: true, match: /^\/(?!\/)/ }, // in-app paths only
  read: { type: Boolean, default: false },
}, { timestamps: true }).index({ workspace: 1, user: 1, createdAt: -1 }));

/** Every reminder about a waiting approval. Kept after the decision. */
export const ApprovalReminder = model('ApprovalReminder', new Schema({
  workspace: workspaceRef,
  repository: { ...ref('Repository'), index: true },
  finding: { type: Schema.Types.ObjectId, ref: 'Finding' }, // one of these two
  pipeline: { type: Schema.Types.ObjectId, ref: 'Pipeline' },
  kind: { type: String, enum: ['reminder', 'overdue', 'escalated'], required: true },
  level: text(50),
  recipients: { type: [String], default: [] }, // names, so it still reads correctly after a member leaves
  dueAt: { type: Date, required: true },
}, { timestamps: { createdAt: true, updatedAt: false } }).index({ finding: 1, _id: -1 }).index({ pipeline: 1, _id: -1 }));

const activitySchema = new Schema({
  workspace: workspaceRef,
  actor: { type: Schema.Types.ObjectId, ref: 'User' }, // absent = the system
  actorName: text(100), // kept so the log still reads correctly after a member leaves
  type: { type: String, enum: ['scan', 'repository', 'report', 'policy', 'team', 'integration', 'vulnerability', 'security'], required: true },
  action: text(200),
  target: text(300),
  event: { type: String, enum: securityEvents }, // these three only for type security
  outcome: { type: String, enum: ['success', 'failure'] },
  ip: { type: String, maxlength: 45 },
  seq: Number, // counts up without gaps per workspace. Absent on entries from before the log was protected
  seal: String, // signature over all fields, see services/activity.ts
}, { timestamps: { createdAt: true, updatedAt: false } })
  .index({ workspace: 1, createdAt: -1 })
  .index({ workspace: 1, seq: 1 }, { unique: true, partialFilterExpression: { seq: { $gt: 0 } } });

/** The log only grows. Entries are written one at a time by `append` in services/activity.ts, and never changed or removed. */
const refuse = () => { throw new Error('Activity entries cannot be changed or deleted.'); };
activitySchema.pre(['updateOne', 'updateMany', 'replaceOne', 'findOneAndUpdate', 'findOneAndReplace', 'findOneAndDelete', 'deleteMany', 'deleteOne'], refuse);
activitySchema.pre(['updateOne', 'deleteOne'], { document: true, query: false }, refuse);
activitySchema.pre('insertMany', refuse);
activitySchema.pre('bulkWrite', refuse);
activitySchema.pre('save', function () { if (!this.isNew) refuse(); });
export const Activity = model('Activity', activitySchema);

export const Job = model('Job', new Schema({
  type: { type: String, enum: ['scan'], required: true },
  scan: { ...ref('Scan'), unique: true },
  status: { type: String, enum: ['queued', 'running', 'done', 'failed'], default: 'queued' },
  attempts: { type: Number, default: 0 },
  lockedUntil: Date, // a crashed worker's job can be picked up again after this
}, { timestamps: true }).index({ status: 1, createdAt: 1 }));
