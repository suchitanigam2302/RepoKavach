import { Schema, model } from 'mongoose';
import { owned, ref, securityEvents, severityCounts, text } from './shared.js';

export const Integration = model('Integration', new Schema({
  ...owned,
  kind: { type: String, enum: ['github', 'docker', 'github-actions', 'slack', 'email', 'jira'], required: true },
  connected: { type: Boolean, default: false },
  settings: { type: Map, of: String, default: {} }, // shown in the UI
  secrets: { type: String, select: false }, // encrypted JSON, never sent to the browser
}, { timestamps: true }).index({ workspace: 1, kind: 1 }, { unique: true }));

/** Figures are copied in when a worker makes the report, so old reports never change. */
export const Report = model('Report', new Schema({
  ...owned,
  repository: { type: Schema.Types.ObjectId, ref: 'Repository' }, // absent = whole workspace
  name: text(200),
  format: { type: String, enum: ['PDF', 'CSV'], required: true },
  periodStart: { type: Date, required: true },
  periodEnd: { type: Date, required: true },
  repositories: { type: Number, default: 0 },
  scans: { type: Number, default: 0 },
  score: { type: Number, default: null },
  severityCounts,
  status: { type: String, enum: ['queued', 'running', 'ready', 'failed'], default: 'ready' }, // absent on reports from before a worker made them
  error: String,
  file: { type: Buffer, select: false }, // there once it is ready
  createdBy: ref('User'),
}, { timestamps: true }).index({ workspace: 1, createdAt: -1 }));

export const Notification = model('Notification', new Schema({
  ...owned,
  user: ref('User'),
  kind: { type: String, enum: ['scan-completed', 'scan-failed', 'critical-vuln', 'system'], required: true },
  title: text(200),
  message: text(1000),
  link: { type: String, required: true, match: /^\/(?!\/)/ }, // in-app paths only
  read: { type: Boolean, default: false },
}, { timestamps: true }).index({ workspace: 1, user: 1, createdAt: -1 }));

/** Every reminder about a waiting approval. Kept after the decision. */
export const ApprovalReminder = model('ApprovalReminder', new Schema({
  ...owned,
  repository: { ...ref('Repository'), index: true },
  finding: { type: Schema.Types.ObjectId, ref: 'Finding' }, // one of these two
  pipeline: { type: Schema.Types.ObjectId, ref: 'Pipeline' },
  kind: { type: String, enum: ['reminder', 'overdue', 'escalated'], required: true },
  level: text(50),
  recipients: { type: [String], default: [] }, // names, so it still reads correctly after a member leaves
  dueAt: { type: Date, required: true },
}, { timestamps: { createdAt: true, updatedAt: false } }).index({ finding: 1, _id: -1 }).index({ pipeline: 1, _id: -1 }));

const activitySchema = new Schema({
  ...owned,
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

/**
 * Work for the worker processes. This is the record of it: Redis only holds the id and decides when it runs, so nothing is lost with Redis.
 * Exactly one of `scan` and `report` is set.
 */
export const Job = model('Job', new Schema({
  type: { type: String, enum: ['scan', 'report'], required: true },
  ...owned,
  repository: { type: Schema.Types.ObjectId, ref: 'Repository' }, // absent for a report about the whole workspace
  scan: { type: Schema.Types.ObjectId, ref: 'Scan' },
  report: { type: Schema.Types.ObjectId, ref: 'Report' },
  status: { type: String, enum: ['queued', 'running', 'done', 'failed', 'cancelled'], default: 'queued' },
  attempts: { type: Number, default: 0 },
  runner: String, // which run holds the job now. A run that lost it may not write any more
  lockedUntil: Date, // a crashed worker's job can be picked up again after this
  nextAttemptAt: Date,
  startedAt: Date,
  finishedAt: Date,
  error: String,
  log: [new Schema({ at: { type: Date, required: true }, level: { type: String, enum: ['info', 'warning', 'error'], required: true }, message: text(1000) }, { _id: false })],
}, { timestamps: true })
  .index({ status: 1, createdAt: 1 })
  .index({ workspace: 1, createdAt: -1 })
  .index({ scan: 1 }, { name: 'one_per_scan', unique: true, partialFilterExpression: { scan: { $exists: true } } })
  .index({ report: 1 }, { name: 'one_per_report', unique: true, partialFilterExpression: { report: { $exists: true } } }));

/** Every worker process says here that it is alive. */
export const WorkerState = model('WorkerState', new Schema({
  _id: { type: String, required: true },
  queues: [String],
  busy: { type: Number, default: 0 }, // jobs it runs now
  scansReady: { type: Boolean, default: false },
  failing: { type: Boolean, default: false },
  scanners: { status: { type: String, enum: ['ok', 'down', 'off'] }, detail: String },
  seenAt: { type: Date, required: true },
}).index({ seenAt: 1 }, { expireAfterSeconds: 86_400 }));

/** Lets one of several workers do what must not be done twice at the same time. */
export const Lease = model('Lease', new Schema({ _id: { type: String, required: true }, holder: { type: String, required: true }, until: { type: Date, required: true } }));

/** Public lists about attacks, the same for every organization. Downloaded as a whole, so no service learns which vulnerabilities somebody has. */
export const ThreatFeed = model('ThreatFeed', new Schema({
  _id: { type: String, enum: ['kev', 'epss'], required: true },
  data: { type: Buffer, select: false }, // compressed
  count: Number,
  updatedAt: Date, // when `data` was last replaced
  checkedAt: Date,
  error: String,
}));
