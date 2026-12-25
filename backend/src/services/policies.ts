import type { InferSchemaType, Types } from 'mongoose';
import { Policy, Workspace } from '../models/index.js';
import { isDuplicate } from './accounts.js';

/** Starting rules for a new workspace. Admins can change or delete all of them. */
const defaults = [
  { name: 'Zero Critical Policy', description: 'Fail any scan that reports a critical severity vulnerability.', category: 'threshold', config: { maxCritical: 0 } },
  { name: 'High Severity Limit', description: 'Fail a scan when high severity findings exceed the allowed budget.', category: 'threshold', config: { maxHigh: 3 } },
  { name: 'Secrets Detection', description: 'Fail scans that detect hardcoded secrets, keys or tokens in source.', category: 'gate', config: { failOnSecrets: true } },
  { name: 'No Exploited Vulnerabilities', description: 'Fail scans with a vulnerability that is on the CISA list of known exploited vulnerabilities, whatever its severity.', category: 'gate', config: { failOnExploited: true } },
  { name: 'Stale Dependency Check', description: 'Warn when dependencies have advisories that have been public for more than 90 days.', category: 'compliance', config: { maxAgeDays: 90 } },
] as const;

export async function ensureDefaultPolicies(workspace: Types.ObjectId) {
  if (!(await Workspace.exists({ _id: workspace, policiesSeeded: { $ne: true } }))) return;
  // Marked only after they are saved: if the database goes away in between, a workspace without rules would pass every scan.
  await Policy.insertMany(defaults.map((p) => ({ ...p, workspace })), { ordered: false }).catch((err) => { if (!isDuplicate(err)) throw err; }); // another request added them
  await Workspace.updateOne({ _id: workspace }, { policiesSeeded: true });
}

export interface PolicyInput { severity: string; scanner: string; publishedAt?: Date | null; cve?: string | null; threat?: { exploited: boolean } | null }
type PolicyDoc = Pick<InferSchemaType<typeof Policy.schema>, 'name' | 'category' | 'config'>;

/** Every rule set on the policy must hold. Compliance policies warn; the others fail the scan. */
export function evaluatePolicy(policy: PolicyDoc, findings: PolicyInput[]) {
  const { maxCritical, maxHigh, failOnSecrets, failOnExploited, maxAgeDays } = policy.config ?? {};
  const count = (test: (f: PolicyInput) => boolean) => findings.filter(test).length;
  const checks: { ok: boolean; text: string }[] = [];
  if (maxCritical != null) {
    const n = count((f) => f.severity === 'critical');
    checks.push({ ok: n <= maxCritical, text: `${n} critical (allowed ${maxCritical})` });
  }
  if (maxHigh != null) {
    const n = count((f) => f.severity === 'high');
    checks.push({ ok: n <= maxHigh, text: `${n} high (allowed ${maxHigh})` });
  }
  if (failOnSecrets) {
    const n = count((f) => f.scanner === 'gitleaks');
    checks.push({ ok: n === 0, text: `${n} secrets (allowed 0)` });
  }
  if (failOnExploited) {
    const n = count((f) => Boolean(f.threat?.exploited));
    const unknown = count((f) => Boolean(f.cve) && !f.threat); // the list has not been downloaded yet
    checks.push({ ok: n === 0, text: `${n} known to be exploited (allowed 0)${unknown ? `, ${unknown} not compared with the list yet` : ''}` });
  }
  if (maxAgeDays != null) {
    const n = count((f) => !!f.publishedAt && Date.now() - f.publishedAt.getTime() > maxAgeDays * 86_400_000);
    checks.push({ ok: n === 0, text: `${n} advisories older than ${maxAgeDays} days` });
  }
  return { policy: policy.name, passed: checks.every((c) => c.ok), blocking: policy.category !== 'compliance', detail: checks.map((c) => c.text).join(', ') };
}
