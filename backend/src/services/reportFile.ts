import PDFDocument from 'pdfkit';
import { toCsv } from '../utils/csv.js';
import type { Counts } from './scoring.js';

export interface ReportData {
  name: string; workspace: string; from: Date; to: Date; score: number | null; scans: number; counts: Counts;
  repositories: { name: string; score: number | null; lastScanAt?: Date | null; open: number }[];
  findings: { severity: string; title: string; repo: string; file: string; line?: number | null; cve?: string | null; cwe?: string | null; scanner: string; status: string; fix: string }[];
}

export const csvReport = (d: ReportData) => Buffer.from(`\uFEFF${toCsv(
  ['Severity', 'Finding', 'Repository', 'File', 'Line', 'CVE', 'CWE', 'Scanner', 'Status', 'Recommended fix'],
  d.findings.map((f) => [f.severity, f.title, f.repo, f.file, f.line, f.cve, f.cwe, f.scanner, f.status, f.fix]),
)}`);

const PDF_FINDINGS = 300;
/** The built-in PDF fonts cover Latin text only. */
const latin = (text: string) => text.replace(/[^\x20-\x7E\xA0-\xFF]/g, '?');
const day = (date: Date) => date.toISOString().slice(0, 10);

export function pdfReport(d: ReportData): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 50, info: { Title: d.name, Author: 'RepoKavach' } });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c)).on('end', () => resolve(Buffer.concat(chunks))).on('error', reject);
    const heading = (text: string) => doc.moveDown(1).font('Helvetica-Bold').fontSize(14).fillColor('#0f172a').text(text).moveDown(0.4);
    const line = (text: string, color = '#334155') => doc.font('Helvetica').fontSize(10).fillColor(color).text(latin(text));

    doc.font('Helvetica-Bold').fontSize(20).fillColor('#1d4ed8').text('RepoKavach security report');
    doc.fontSize(13).fillColor('#0f172a').text(latin(d.name));
    line(`${d.workspace}  |  ${day(d.from)} to ${day(d.to)}`, '#64748b');
    heading('Summary');
    line(`Security score: ${d.score ?? 'no completed scans'}${d.score === null ? '' : ' / 100'}`);
    line(`Scans in this period: ${d.scans}`);
    line(`Open findings: ${d.counts.critical} critical, ${d.counts.high} high, ${d.counts.medium} medium, ${d.counts.low} low`);
    heading('Repositories');
    if (!d.repositories.length) line('No repositories connected.');
    for (const r of d.repositories) line(`${r.name}: score ${r.score ?? '-'}, ${r.open} open findings, last scan ${r.lastScanAt ? day(r.lastScanAt) : 'never'}`);
    heading('Open findings');
    const open = d.findings.filter((f) => f.status === 'open');
    if (!open.length) line('No open findings.');
    for (const f of open.slice(0, PDF_FINDINGS)) {
      if (doc.y > 720) doc.addPage();
      const color = { critical: '#b91c1c', high: '#c2410c', medium: '#a16207' }[f.severity] ?? '#047857';
      doc.moveDown(0.5).font('Helvetica-Bold').fontSize(10).fillColor(color).text(`${f.severity.toUpperCase()}  `, { continued: true }).fillColor('#0f172a').text(latin(f.title.slice(0, 200)));
      line([f.repo, `${f.file}${f.line ? `:${f.line}` : ''}`, f.cve, f.cwe, f.scanner].filter(Boolean).join('  |  '), '#64748b');
      line(`Fix: ${f.fix.replace(/\s+/g, ' ').slice(0, 400)}`);
    }
    if (open.length > PDF_FINDINGS) { doc.moveDown(); line(`${open.length - PDF_FINDINGS} more open findings are not shown here. The CSV report lists all of them.`); }
    doc.end();
  });
}
