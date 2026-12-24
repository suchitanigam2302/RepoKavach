import { createHash } from 'node:crypto';
import type { severities } from '../models/shared.js';

export interface RawFinding {
  scanner: 'semgrep' | 'bandit' | 'gitleaks' | 'trivy' | 'trivy-image';
  ruleId: string; title: string; description: string; severity: (typeof severities)[number];
  cve?: string; cwe?: string; file: string; line?: number; publishedAt?: Date;
  /** Identifies the issue inside its file, so it is recognised after lines move. */
  identity: string;
  effort: 'Quick fix' | 'Moderate' | 'Major refactor';
  suggestedFix: string; steps: { instruction: string; code?: string }[];
}
export type Finding = RawFinding & { fingerprint: string };

/* The parts of each tool's report that we read. */
interface SemgrepReport { results: { check_id: string; path: string; start: { line: number }; extra: { message: string; severity: string; fix?: string; metadata?: { cwe?: string | string[]; impact?: string; likelihood?: string; references?: string[] } } }[]; errors: { level: string; message: string }[] }
interface BanditReport { results: { filename: string; line_number: number; issue_text: string; issue_severity: string; issue_confidence: string; issue_cwe?: { id?: number }; test_id: string; test_name: string; more_info: string }[] }
type GitleaksReport = { RuleID: string; Description: string; File: string; StartLine: number }[];
interface TrivyReport { Results?: { Target: string; Class?: string;
  Vulnerabilities?: { VulnerabilityID: string; PkgName: string; InstalledVersion: string; FixedVersion?: string; Title?: string; Description?: string; Severity: string; CweIDs?: string[]; PublishedDate?: string; PrimaryURL?: string }[];
  Misconfigurations?: { ID: string; Title: string; Description: string; Message: string; Resolution?: string; Severity: string; PrimaryURL?: string; CauseMetadata?: { StartLine?: number } }[] }[] }

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const firstSentence = (text: string) => clip(text.replace(/\s+/g, ' ').split(/(?<=\.)\s/)[0]!.trim(), 160);
const cweId = (value?: string) => /CWE-\d+/.exec(value ?? '')?.[0];
const humanize = (id: string) => { const words = id.split('.').at(-1)!.replaceAll('-', ' ').replaceAll('_', ' '); return words[0]!.toUpperCase() + words.slice(1); };
const rescan: RawFinding['steps'][number] = { instruction: 'Run a new RepoKavach scan to confirm that the finding is gone.' };
const isLevel = (v: string): v is 'critical' | 'high' | 'medium' | 'low' => ['critical', 'high', 'medium', 'low'].includes(v);
const level = (value: string) => { const v = value.toLowerCase(); return isLevel(v) ? v : 'low'; };

function semgrepSeverity(extra: SemgrepReport['results'][number]['extra']): RawFinding['severity'] {
  const { impact, likelihood } = extra.metadata ?? {};
  if (impact === 'HIGH' && likelihood === 'HIGH') return 'critical';
  if (impact === 'HIGH' && likelihood === 'MEDIUM') return 'high';
  return ({ CRITICAL: 'critical', ERROR: 'high', HIGH: 'high', WARNING: 'medium', MEDIUM: 'medium' } as const)[extra.severity as 'ERROR'] ?? 'low';
}

export const fromSemgrep = (report: SemgrepReport): RawFinding[] => report.results.map((r) => {
  const cwe = r.extra.metadata?.cwe;
  const link = r.extra.metadata?.references?.[0];
  return {
    scanner: 'semgrep', ruleId: r.check_id.replace(/^.*?rules\./, ''), title: humanize(r.check_id), description: r.extra.message,
    severity: semgrepSeverity(r.extra), cwe: cweId(Array.isArray(cwe) ? cwe[0] : cwe), file: r.path, line: r.start.line, identity: 'line',
    effort: r.extra.fix ? 'Quick fix' : 'Moderate', suggestedFix: r.extra.message,
    steps: [
      { instruction: `Open ${r.path} at line ${r.start.line} and review the flagged code.` },
      ...(r.extra.fix ? [{ instruction: 'Apply the fix suggested by the rule.', code: clip(r.extra.fix, 2000) }] : []),
      ...(link ? [{ instruction: `Background: ${link}` }] : []), rescan,
    ],
  };
});

export const fromBandit = (report: BanditReport): RawFinding[] => report.results
  .filter((r) => r.issue_confidence !== 'LOW')
  .map((r) => ({
    scanner: 'bandit', ruleId: r.test_id, title: firstSentence(r.issue_text), description: r.issue_text, severity: level(r.issue_severity),
    cwe: r.issue_cwe?.id ? `CWE-${r.issue_cwe.id}` : undefined, file: r.filename, line: r.line_number, identity: 'line',
    effort: 'Moderate', suggestedFix: r.issue_text,
    steps: [{ instruction: `Open ${r.filename} at line ${r.line_number} and review the flagged code.` }, { instruction: `Follow the guidance for this rule: ${r.more_info}` }, rescan],
  }));

export const fromGitleaks = (report: GitleaksReport): RawFinding[] => report.map((r) => ({
  scanner: 'gitleaks', ruleId: r.RuleID, title: `${humanize(r.RuleID)} committed to the repository`, description: r.Description,
  severity: r.RuleID === 'generic-api-key' ? 'high' : 'critical', cwe: 'CWE-798', file: r.File, line: r.StartLine, identity: 'secret',
  effort: 'Moderate', suggestedFix: 'Revoke this secret first, then remove it from the code and load it from the environment or a secrets manager.',
  steps: [
    { instruction: 'Revoke or rotate the secret with its provider. Treat it as already leaked.' },
    { instruction: `Remove it from ${r.File}, line ${r.StartLine}, and load it from the environment instead.` },
    { instruction: 'Remember that the old value stays in the git history, which is why revoking it matters.' }, rescan,
  ],
}));

export const fromTrivy = (report: TrivyReport): RawFinding[] => (report.Results ?? []).flatMap((result) => [
  ...(result.Vulnerabilities ?? []).map((v): RawFinding => {
    const major = (version?: string) => version?.match(/\d+/)?.[0];
    const versions = v.FixedVersion?.split(/,\s*/).join(' or ');
    const fix = versions ? `Update ${v.PkgName} from ${v.InstalledVersion} to ${versions}.` : `No fixed version of ${v.PkgName} exists yet. Consider replacing it, or limit how it is used.`;
    return {
      scanner: 'trivy', ruleId: v.VulnerabilityID, title: clip(v.Title || `${v.VulnerabilityID} in ${v.PkgName}`, 300), description: clip(v.Description ?? '', 4000),
      severity: level(v.Severity), cve: v.VulnerabilityID, cwe: v.CweIDs?.[0], file: result.Target, identity: `${v.PkgName}@${v.InstalledVersion}`,
      publishedAt: v.PublishedDate ? new Date(v.PublishedDate) : undefined,
      effort: !v.FixedVersion ? 'Major refactor' : major(v.FixedVersion) === major(v.InstalledVersion) ? 'Quick fix' : 'Moderate', suggestedFix: fix,
      steps: [{ instruction: fix }, ...(v.PrimaryURL ? [{ instruction: `Read the advisory: ${v.PrimaryURL}` }] : []), { instruction: 'Run your tests after the update.' }, rescan],
    };
  }),
  ...(result.Misconfigurations ?? []).map((m): RawFinding => ({
    scanner: 'trivy', ruleId: m.ID, title: m.Title, description: `${m.Description} ${m.Message}`, severity: level(m.Severity),
    file: result.Target, line: m.CauseMetadata?.StartLine || undefined, identity: m.Message, effort: 'Quick fix', suggestedFix: m.Resolution || m.Message,
    steps: [{ instruction: m.Resolution || m.Message }, ...(m.PrimaryURL ? [{ instruction: `Background: ${m.PrimaryURL}` }] : []), rescan],
  })),
]);

/** Packages inside a container image. Neither the tag nor the system version is part of the place, so a rebuilt image keeps its findings. */
export const fromTrivyImage = (report: TrivyReport, image: string): RawFinding[] => (report.Results ?? []).flatMap((result) => {
  const place = `image://${image.replace(/:[^/:]+$/, '')}`;
  return fromTrivy({ Results: [{ ...result, Target: result.Class === 'os-pkgs' ? place : `${place}/${result.Target}` }] }).map((f): RawFinding => ({
    ...f, scanner: 'trivy-image',
    steps: [...f.steps.slice(0, -2), { instruction: 'Update the base image or the package in the Dockerfile, rebuild the image and replace the running containers.' }, rescan],
  }));
});

/** Adds a stable fingerprint and removes the same issue reported twice. */
export function finalize(raw: RawFinding[], lineText: (file: string, line: number) => string): Finding[] {
  const at = (f: RawFinding) => `${f.file}:${f.line}`;
  const secrets = new Set(raw.filter((f) => f.scanner === 'gitleaks').map(at));
  const semgrep = new Set(raw.filter((f) => f.scanner === 'semgrep').map((f) => `${at(f)}:${f.cwe}`));
  const seen = new Map<string, number>();
  const unique = new Map<string, Finding>();
  for (const f of raw) {
    if (f.scanner === 'semgrep' && f.ruleId.includes('secrets') && secrets.has(at(f))) continue;
    if (f.scanner === 'bandit' && semgrep.has(`${at(f)}:${f.cwe}`)) continue;
    let identity = f.identity;
    if (identity === 'line' || identity === 'secret') {
      // Several matches on identical lines stay separate. Secret text is never read here.
      const base = `${f.scanner}|${f.ruleId}|${f.file}|${identity === 'line' && f.line ? lineText(f.file, f.line) : ''}`;
      const n = seen.get(base) ?? 0;
      seen.set(base, n + 1);
      identity = `${base}|${n}`;
    }
    const fingerprint = createHash('sha256').update([f.scanner, f.ruleId, f.file, identity].join('|')).digest('hex');
    if (!unique.has(fingerprint)) unique.set(fingerprint, { ...f, fingerprint });
  }
  return [...unique.values()];
}
