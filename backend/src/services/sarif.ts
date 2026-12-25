import type { InferSchemaType } from 'mongoose';
import { env } from '../config/env.js';
import { Finding, type Scan } from '../models/index.js';
import { severities } from '../models/shared.js';

const levels = { critical: 'error', high: 'error', medium: 'warning', low: 'note' } as const;
/** GitHub derives its own severity from this number, which follows CVSS. */
const scores = { critical: '9.5', high: '8.0', medium: '5.5', low: '2.0' } as const;

/** The findings of one scan as SARIF 2.1.0. Ignored ones are left out. */
export async function sarifOf(scan: Pick<InferSchemaType<typeof Scan.schema>, 'number' | 'findings'>) {
  const found = (await Finding.find({ _id: { $in: scan.findings }, status: { $ne: 'ignored' } }).lean())
    .sort((a, b) => severities.indexOf(a.severity) - severities.indexOf(b.severity)); // so that a rule takes the highest severity it was found with
  const rules = new Map<string, { index: number; rule: object }>();
  const results = found.map((f) => {
    const id = `${f.scanner}/${f.ruleId}`;
    if (!rules.has(id)) rules.set(id, { index: rules.size, rule: {
      id, shortDescription: { text: f.title }, fullDescription: { text: (f.description || f.title).slice(0, 1000) },
      help: { text: f.remediation?.suggestedFix || 'See the finding in RepoKavach.' },
      properties: { 'security-severity': scores[f.severity], tags: ['security', ...(f.cwe ? [`external/cwe/${f.cwe.toLowerCase()}`] : []), ...(f.cve ? [f.cve] : [])] },
    } });
    return {
      ruleId: id, ruleIndex: rules.get(id)!.index, level: levels[f.severity],
      message: { text: f.description && f.description !== f.title ? `${f.title}\n${f.description}`.slice(0, 4000) : f.title },
      locations: [{ physicalLocation: { artifactLocation: { uri: f.file.split(/[\\/]/).map(encodeURIComponent).join('/') }, region: { startLine: Math.max(1, f.line ?? 1) } } }],
      partialFingerprints: { primaryLocationLineHash: f.fingerprint }, // recognised after lines move
    };
  });
  return {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json', version: '2.1.0',
    runs: [{
      tool: { driver: { name: 'RepoKavach', informationUri: env.APP_URL, rules: [...rules.values()].map((r) => r.rule) } },
      automationDetails: { id: 'repokavach/' }, results,
    }],
  };
}
