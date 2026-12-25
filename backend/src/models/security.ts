import { Schema, model } from 'mongoose';
import { deadlineSchema, owned, ref, remediationStatuses, scanModules, severities, severityCounts, text } from './shared.js';

export const Repository = model('Repository', new Schema({
  ...owned,
  githubId: { type: Number, required: true },
  githubAccountId: { type: Number, default: null }, // the GitHub account that gives access through the GitHub App. null = a public repository added by link
  githubUser: { type: Schema.Types.ObjectId, ref: 'User', default: null }, // set if that is this member's personal account. null = an organization
  shared: { type: Boolean, default: true }, // false = only githubUser may see it, admins included. See services/visibility.ts
  owner: text(100),
  name: text(100),
  language: { type: String, default: 'Unknown' },
  defaultBranch: text(255),
  private: { type: Boolean, required: true },
  lastScanAt: Date,
  score: { type: Number, min: 0, max: 100, default: null }, // null = never scanned
  image: { type: String, maxlength: 255 }, // name:tag on this server's Docker, set by an admin with Docker access
  schedule: { every: { type: String, enum: ['daily', 'weekly'] }, nextAt: Date }, // scans the default branch by itself. Absent = off
  webhook: { secret: { type: String, select: false }, enabledAt: Date, lastEventAt: Date }, // the secret is encrypted
}, { timestamps: true }).index({ workspace: 1, githubId: 1 }, { unique: true }).index({ 'schedule.nextAt': 1 }, { sparse: true }).index({ githubId: 1 }));

/**
 * passed / warning / failed are policy verdicts on a scan that really ran.
 * error means a scanner did not finish, so there is no verdict.
 */
export const scanStatuses = ['queued', 'running', 'passed', 'warning', 'failed', 'error', 'cancelled'] as const;

const stage = new Schema({
  key: { type: String, enum: ['validate', 'source', 'secrets', 'dependencies', 'container', 'aggregate', 'risk', 'result'], required: true },
  status: { type: String, enum: ['pending', 'running', 'success', 'failed', 'skipped'], default: 'pending' },
  startedAt: Date,
  finishedAt: Date,
  detail: { type: String, default: '' },
  log: { type: String, default: '', maxlength: 100_000 },
}, { _id: false });

export const Scan = model('Scan', new Schema({
  ...owned,
  repository: ref('Repository'),
  number: { type: Number, required: true },
  branch: text(255),
  commit: String,
  modules: { type: [{ type: String, enum: scanModules }], required: true, validate: (v: string[]) => v.length > 0 },
  trigger: { type: String, enum: ['manual', 'push', 'pull_request', 'schedule', 'ci'], required: true },
  requestedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  status: { type: String, enum: scanStatuses, default: 'queued' },
  stages: [stage],
  findings: [{ type: Schema.Types.ObjectId, ref: 'Finding' }], // what this scan saw
  severityCounts,
  score: { type: Number, min: 0, max: 100, default: null },
  policyResults: [new Schema({ policy: String, passed: Boolean, blocking: Boolean, detail: String }, { _id: false })],
  error: String,
  startedAt: Date,
  finishedAt: Date,
}, { timestamps: true })
  .index({ workspace: 1, number: 1 }, { unique: true })
  .index({ workspace: 1, createdAt: -1 })
  .index({ repository: 1, createdAt: -1 })
  .index({ organization: 1, createdAt: -1 }));

export const Finding = model('Finding', new Schema({
  ...owned,
  repository: ref('Repository'),
  fingerprint: { type: String, required: true }, // same issue in a later scan = same fingerprint
  scanner: { type: String, enum: ['semgrep', 'bandit', 'gitleaks', 'trivy', 'trivy-image'], required: true },
  ruleId: { type: String, required: true },
  title: text(500),
  description: { type: String, default: '' },
  severity: { type: String, enum: severities, required: true },
  cve: String,
  threat: { type: new Schema({ // what is known about attacks on this CVE, see services/threats.ts
    exploited: { type: Boolean, required: true }, since: String, // on CISA's list of known exploited vulnerabilities, and since which day
    epss: Number, // chance of attacks in the next 30 days, 0 to 1
  }, { _id: false }), default: null },
  cwe: String,
  file: { type: String, required: true },
  branch: { type: String, required: true }, // branch it was last seen on
  publishedAt: Date, // when a dependency advisory became public
  line: Number,
  status: { type: String, enum: ['open', 'resolved', 'ignored'], default: 'open' },
  falsePositiveReason: { type: String, maxlength: 1000 },
  remediation: {
    status: { type: String, enum: remediationStatuses, default: 'unresolved' },
    effort: { type: String, enum: ['Quick fix', 'Moderate', 'Major refactor'], default: 'Moderate' },
    suggestedFix: { type: String, default: '' },
    steps: [new Schema({ instruction: { type: String, required: true }, code: String }, { _id: false })],
    closure: { type: new Schema({ // the latest evidence
      kind: { type: String, enum: ['fixed', 'false-positive'], required: true },
      description: { type: String, required: true, maxlength: 2000 },
      commit: { type: String, default: null },
      details: { type: String, default: '', maxlength: 5000 },
      submittedBy: ref('User'),
      submittedByName: { type: String, required: true },
      submittedAt: { type: Date, required: true },
      deadline: { type: deadlineSchema, default: null },
    }, { _id: false }), default: null },
    history: [new Schema({
      at: { type: Date, required: true }, actor: { type: String, required: true },
      action: { type: String, enum: ['submitted', 'approved', 'rejected', 'withdrawn', 'reopened'], required: true },
      comment: { type: String, default: '', maxlength: 2000 }, commit: String,
    }, { _id: false })],
    task: { type: new Schema({ // who fixes it
      assignee: ref('User'),
      assigneeName: { type: String, required: true },
      note: { type: String, default: '', maxlength: 2000 },
      dueOn: { type: String, default: null }, // YYYY-MM-DD
      assignedBy: { type: String, required: true },
      assignedAt: { type: Date, required: true },
    }, { _id: false }), default: null },
    reopenedAt: Date, // when a scan last found it again after it was gone
  },
  firstScan: ref('Scan'),
  lastScan: ref('Scan'),
  resolvedAt: Date,
}, { timestamps: true })
  .index({ repository: 1, fingerprint: 1 }, { unique: true })
  .index({ workspace: 1, status: 1, severity: 1 })
  .index({ lastScan: 1 })
  .index({ cve: 1 }, { sparse: true })
  .index({ 'remediation.status': 1 }, { partialFilterExpression: { 'remediation.status': 'pending-approval' } }));

export const Policy = model('Policy', new Schema({
  ...owned,
  name: text(100),
  description: text(500),
  category: { type: String, enum: ['threshold', 'gate', 'compliance'], required: true },
  enabled: { type: Boolean, default: true },
  config: {
    maxCritical: { type: Number, min: 0 },
    maxHigh: { type: Number, min: 0 },
    failOnSecrets: Boolean,
    failOnExploited: Boolean,
    maxAgeDays: { type: Number, min: 1 },
  },
}, { timestamps: true }).index({ workspace: 1, name: 1 }, { unique: true }));
