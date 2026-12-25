import { Schema, model } from 'mongoose';
import { owned, ref, text } from './shared.js';

/** One member's own GitHub account. Its tokens act as that person, so nobody else may use or see them. */
export const GithubAccount = model('GithubAccount', new Schema({
  ...owned,
  user: ref('User'),
  githubId: { type: Number, required: true },
  login: text(100),
  secrets: { type: String, select: false, default: null }, // encrypted JSON: the access and refresh tokens
  expiresAt: { type: Date, default: null }, // of the access token. null = it does not expire
  refreshingUntil: { type: Date, default: null }, // one process is getting new tokens, the others wait for them
  status: { type: String, enum: ['active', 'revoked'], default: 'active' },
  connectedAt: { type: Date, default: Date.now },
}, { timestamps: true })
  .index({ workspace: 1, user: 1 }, { unique: true })
  .index({ workspace: 1, githubId: 1 }, { unique: true })
  .index({ githubId: 1 }));

/** An organization whose owner installed the GitHub App. It has no stored token: the app asks for a short one when needed. */
export const GithubOrganization = model('GithubOrganization', new Schema({
  ...owned,
  accountId: { type: Number, required: true },
  login: text(100),
  installationId: { type: Number, required: true, index: true },
  /** removed is final: a new installation has to be linked again by an owner. */
  status: { type: String, enum: ['active', 'suspended', 'removed'], default: 'active' },
  selection: { type: String, enum: ['all', 'selected'], default: 'selected' },
  missing: { type: [String], default: [] }, // permissions the owner has not accepted
  linkedBy: ref('User'),
  linkedByName: text(100),
  linkedAt: { type: Date, default: Date.now },
  lastEventAt: { type: Date, default: null },
}, { timestamps: true }).index({ workspace: 1, accountId: 1 }, { unique: true }));
