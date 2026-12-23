import { Schema } from 'mongoose';

export const severities = ['critical', 'high', 'medium', 'low'] as const;
export const roles = ['Admin', 'Developer', 'Viewer'] as const;
export const scanModules = ['sast', 'sca', 'secrets', 'iac'] as const;

export const ref = (model: string) => ({ type: Schema.Types.ObjectId, ref: model, required: true as const });

/** Every record a customer owns carries this, and every query must filter on it. */
export const workspaceRef = ref('Workspace');

const count = { type: Number, default: 0, min: 0 };
export const severityCounts = { critical: count, high: count, medium: count, low: count };

export const text = (maxlength = 200) => ({ type: String, required: true as const, trim: true, maxlength });
