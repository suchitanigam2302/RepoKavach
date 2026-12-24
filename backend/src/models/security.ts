import { Schema, model } from 'mongoose';
import { ref, scanModules, severities, severityCounts, text, workspaceRef } from './shared.js';

export const Repository = model('Repository', new Schema({
  workspace: workspaceRef,
  githubId: { type: Number, required: true },
  installationId: Number, // absent for public repositories added by URL
  owner: text(100),
  name: text(100),
  language: { type: String, default: 'Unknown' },
  defaultBranch: text(255),
  private: { type: Boolean, required: true },
  lastScanAt: Date,
  score: { type: Number, min: 0, max: 100, default: null }, // null = never scanned
}, { timestamps: true }).index({ workspace: 1, githubId: 1 }, { unique: true }));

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
  workspace: workspaceRef,
  repository: ref('Repository'),
  number: { type: Number, required: true },
  branch: text(255),
  commit: String,
  modules: { type: [{ type: String, enum: scanModules }], required: true, validate: (v: string[]) => v.length > 0 },
  trigger: { type: String, enum: ['manual', 'push', 'schedule'], required: true },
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
  .index({ repository: 1, createdAt: -1 }));

export const Finding = model('Finding', new Schema({
  workspace: workspaceRef,
  repository: ref('Repository'),
  fingerprint: { type: String, required: true }, // same issue in a later scan = same fingerprint
  scanner: { type: String, enum: ['semgrep', 'bandit', 'gitleaks', 'trivy'], required: true },
  ruleId: { type: String, required: true },
  title: text(500),
  description: { type: String, default: '' },
  severity: { type: String, enum: severities, required: true },
  cve: String,
  cwe: String,
  file: { type: String, required: true },
  branch: { type: String, required: true }, // branch it was last seen on
  publishedAt: Date, // when a dependency advisory became public
  line: Number,
  status: { type: String, enum: ['open', 'resolved', 'ignored'], default: 'open' },
  falsePositiveReason: { type: String, maxlength: 1000 },
  remediation: {
    status: { type: String, enum: ['unresolved', 'in-progress', 'resolved'], default: 'unresolved' },
    effort: { type: String, enum: ['Quick fix', 'Moderate', 'Major refactor'], default: 'Moderate' },
    suggestedFix: { type: String, default: '' },
    steps: [new Schema({ instruction: { type: String, required: true }, code: String }, { _id: false })],
  },
  firstScan: ref('Scan'),
  lastScan: ref('Scan'),
  resolvedAt: Date,
}, { timestamps: true })
  .index({ repository: 1, fingerprint: 1 }, { unique: true })
  .index({ workspace: 1, status: 1, severity: 1 })
  .index({ lastScan: 1 }));

export const Policy = model('Policy', new Schema({
  workspace: workspaceRef,
  name: text(100),
  description: text(500),
  category: { type: String, enum: ['threshold', 'gate', 'compliance'], required: true },
  enabled: { type: Boolean, default: true },
  config: {
    maxCritical: { type: Number, min: 0 },
    maxHigh: { type: Number, min: 0 },
    failOnSecrets: Boolean,
    maxAgeDays: { type: Number, min: 1 },
  },
}, { timestamps: true }).index({ workspace: 1, name: 1 }, { unique: true }));
