import { Schema, model } from 'mongoose';
import { ref, severityCounts, text, workspaceRef } from './shared.js';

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

export const Activity = model('Activity', new Schema({
  workspace: workspaceRef,
  actor: { type: Schema.Types.ObjectId, ref: 'User' }, // absent = the system
  actorName: text(100), // kept so the log still reads correctly after a member leaves
  type: { type: String, enum: ['scan', 'repository', 'report', 'policy', 'team', 'integration', 'vulnerability'], required: true },
  action: text(200),
  target: text(300),
}, { timestamps: { createdAt: true, updatedAt: false } }).index({ workspace: 1, createdAt: -1 }));

export const Job = model('Job', new Schema({
  type: { type: String, enum: ['scan'], required: true },
  scan: { ...ref('Scan'), unique: true },
  status: { type: String, enum: ['queued', 'running', 'done', 'failed'], default: 'queued' },
  attempts: { type: Number, default: 0 },
  lockedUntil: Date, // a crashed worker's job can be picked up again after this
}, { timestamps: true }).index({ status: 1, createdAt: 1 }));
