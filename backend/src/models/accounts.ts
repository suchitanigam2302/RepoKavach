import { Schema, model } from 'mongoose';
import { approvalSettings, companySizes, planIds, organizationPermissions, organizationRef, organizationRoleFor, organizationRoles, owned, ref, roles, text, workspaceRef } from './shared.js';

const email = { type: String, required: true as const, trim: true, lowercase: true, maxlength: 254 };

export const User = model('User', new Schema({
  name: text(100),
  email: { ...email, unique: true },
  emailVerified: { type: Boolean, default: true }, // false until they open the link we sent. Accounts from before this existed have no value and count as verified
  title: { type: String, trim: true, maxlength: 100, default: '' },
  platformAdmin: { type: Boolean, default: false }, // runs this server. Only src/platformAdmin.ts sets it, never a request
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

/** Proves that somebody reads the mailbox of `email`: of a new account, or of the address they want to change to. */
export const EmailVerification = model('EmailVerification', new Schema({
  user: { ...ref('User'), unique: true }, email, tokenHash, expiresAt,
}, { timestamps: true }));

const optional = (maxlength: number) => ({ type: String, trim: true, maxlength, default: '' });

/** A company. It owns workspaces, and through them every other record. */
export const Organization = model('Organization', new Schema({
  name: text(100),
  plan: { type: String, enum: planIds, default: 'unlimited' }, // see services/plans.ts
  usage: { month: String, scans: { type: Number, default: 0 } }, // scans started in that month
  deletion: { // absent = nobody asked for it. See services/deletion.ts
    at: Date, requestedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    purgedAt: Date, // everything inside is gone, and only this record is left
  },
  profile: {
    website: optional(300),
    industry: optional(100),
    size: { type: String, enum: ['', ...companySizes], default: '' },
    country: optional(100),
    contactEmail: optional(254), // who to contact about security
    description: optional(1000),
  },
  createdBy: ref('User'),
}, { timestamps: true }).index({ 'deletion.at': 1 }, { sparse: true }));

/**
 * What somebody may do for the company. It gives no access to a workspace: that is what a Membership is for. Everybody with a Membership has one of these.
 * A Viewer is read-only in every workspace. Somebody inactive keeps their roles and work, but cannot open anything.
 */
export const OrganizationMembership = model('OrganizationMembership', new Schema({
  organization: organizationRef,
  user: { ...ref('User'), index: true },
  role: { type: String, enum: organizationRoles, required: true },
  permissions: { type: [{ type: String, enum: organizationPermissions }], default: null }, // null: those of the role
  active: { type: Boolean, default: true },
}, { timestamps: true }).index({ organization: 1, user: 1 }, { unique: true }));

/** One team's area inside an organization, with its own members, repositories, policies and settings. */
export const Workspace = model('Workspace', new Schema({
  organization: { ...organizationRef, index: true },
  name: text(100),
  policiesSeeded: { type: Boolean, default: false },
  scanCounter: { type: Number, default: 0 }, // source of the SCN-<n> numbers
  pipelineCounter: { type: Number, default: 0 }, // source of the PL-<n> numbers
  activityCount: { type: Number, default: 0 }, // number of the last activity entry, to notice when the newest ones are deleted
  approvals: { type: approvalSettings, default: () => ({}) },
}, { timestamps: true }));

export const Membership = model('Membership', new Schema({
  ...owned,
  user: { ...ref('User'), index: true },
  role: { type: String, enum: roles, required: true },
  reportsTo: { type: Schema.Types.ObjectId, ref: 'Membership', default: null }, // the direct manager (N+1)
  lastActiveAt: Date,
  active: { type: Boolean, default: true }, // copied from the OrganizationMembership, so that approvers and recipients are found with one query
}, { timestamps: true }).index({ workspace: 1, user: 1 }, { unique: true }).index({ organization: 1, user: 1 }));

export const Invite = model('Invite', new Schema({
  ...owned, name: text(100), email,
  role: { type: String, enum: roles, required: true },
  organizationRole: { type: String, enum: organizationRoles, default(this: { role: (typeof roles)[number] }) { return organizationRoleFor(this.role); } },
  invitedBy: ref('User'), tokenHash,
  expiresAt, // when it is deleted
  linkExpiresAt: { type: Date, default: null }, // when the link stops working, which is earlier so that it can still be sent again. Older invitations have only expiresAt
}, { timestamps: true }).index({ workspace: 1, email: 1 }, { unique: true }).index({ organization: 1 }));
/** Invitations whose link still works. */
export const openInvite = (now = new Date()) => ({ expiresAt: { $gt: now }, linkExpiresAt: { $not: { $lte: now } } });

/** Lets a build server start scans of one workspace and read their results, and nothing else. Only the hash is stored. */
export const ApiKey = model('ApiKey', new Schema({
  ...owned, name: text(100), tokenHash,
  hint: text(20), // the start of the key, to recognise it
  createdBy: ref('User'), createdByName: text(100), // it keeps working when that person leaves
  expiresAt: { type: Date, default: null },
  lastUsedAt: Date,
}, { timestamps: true }).index({ workspace: 1 }));
