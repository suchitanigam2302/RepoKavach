import type { Response } from 'express';

/** Quotes every cell, and stops spreadsheet apps from running a cell as a formula. */
const cell = (value: unknown) => {
  const text = value instanceof Date ? value.toISOString() : String(value ?? '');
  return `"${(/^[=+\-@\t\r]/.test(text) ? `'${text}` : text).replaceAll('"', '""')}"`;
};

export const toCsv = (header: string[], rows: unknown[][]) => [header, ...rows].map((row) => row.map(cell).join(',')).join('\r\n');

export function sendCsv(res: Response, filename: string, csv: string) {
  res.attachment(filename).type('text/csv').send(`\uFEFF${csv}`);
}
