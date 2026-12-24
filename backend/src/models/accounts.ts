import { Schema, model } from 'mongoose';
import { approvalSettings, ref, roles, text, workspaceRef } from './shared.js';

const email = { type: String, required: true as const, trim: true, lowercase: true, maxlength: 254 };

export const User = model('User', new Schema({
  name: text(100),
  email: { ...email, unique: true },
  title: { type: String, trim: true, maxlength: 100, default: '' },
  // select: false keeps secrets out of query results unless explicitly requested
  passwordHash: { type: String, required: true, select: false },
  passwordChangedAt: { type: Date, default: Date.now },
  twoFactor: {
    enabled: { type: Boolean, default: false },
    secret: { type: String, select: false }, // encrypted
    lastStep: { type: Number, select: false }, // stops a code being used twice
    recoveryHashes: { type: [String], select: false },
  },
  preferences: {
    theme: { type: String, enum: ['dark', 'light', 'system'], default: 'dark' },
    density: { type: String, enum: ['comfortable', 'compact'], default: 'comfortable' },
    lastDigestAt: Date,
    lastWeeklyAt: Date,
    timezone: { type: String, enum: ['Local', 'UTC', 'CET', 'EST'], default: 'Local' },
    sessionAlerts: { type: Boolean, default: false },
    notify: {
      critical: { type: Boolean, default: true },
      digest: { type: Boolean, default: false },
      pipeline: { type: Boolean, default: true },
      weekly: { type: Boolean, default: false },
      approvals: { type: Boolean, default: true },
    },
  },
}, { timestamps: true }));

/** Expired rows are deleted by MongoDB itself. */
const expiresAt = { type: Date, required: true as const, expires: 0 };
const tokenHash = { type: String, required: true as const, unique: true };

export const Session = model('Session', new Schema({
  user: { ...ref('User'), index: true },
  workspace: workspaceRef,
  tokenHash,
  previousHash: { type: String, index: true },
  rotatedAt: Date,
  userAgent: { type: String, maxlength: 300, default: '' },
  expiresAt,
}, { timestamps: true }));

export const PasswordReset = model('PasswordReset', new Schema({
  user: { ...ref('User'), index: true }, tokenHash, expiresAt,
}, { timestamps: true }));

export const Workspace = model('Workspace', new Schema({
  name: text(100),
  policiesSeeded: { type: Boolean, default: false },
  scanCounter: { type: Number, default: 0 }, // source of the SCN-<n> numbers
  pipelineCounter: { type: Number, default: 0 }, // source of the PL-<n> numbers
  activityCount: { type: Number, default: 0 }, // number of the last activity entry, to notice when the newest ones are deleted
  approvals: { type: approvalSettings, default: () => ({}) },
}, { timestamps: true }));

export const Membership = model('Membership', new Schema({
  workspace: workspaceRef,
  user: { ...ref('User'), index: true },
  role: { type: String, enum: roles, required: true },
  reportsTo: { type: Schema.Types.ObjectId, ref: 'Membership', default: null }, // the direct manager (N+1)
  lastActiveAt: Date,
}, { timestamps: true }).index({ workspace: 1, user: 1 }, { unique: true }));

export const Invite = model('Invite', new Schema({
  workspace: workspaceRef, name: text(100), email,
  role: { type: String, enum: roles, required: true },
  invitedBy: ref('User'), tokenHash, expiresAt,
}, { timestamps: true }).index({ workspace: 1, email: 1 }, { unique: true }));
