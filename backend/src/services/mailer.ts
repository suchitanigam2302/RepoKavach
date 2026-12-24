import { createTransport } from 'nodemailer';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';

export interface Mail { to: string; subject: string; text: string }

/** Filled only in tests. */
export const testOutbox: Mail[] = [];

const smtp = env.SMTP_URL ? createTransport(env.SMTP_URL) : null;
if (!smtp && env.NODE_ENV === 'production') throw new Error('SMTP_URL is required in production.');

/** Signs in to the mail server without sending anything. Null means that none is set up. */
export async function checkMail(): Promise<boolean | null> {
  if (!smtp) return null;
  const timeout = new Promise<false>((resolve) => { setTimeout(() => resolve(false), 5000).unref(); });
  return Promise.race([smtp.verify().then(() => true, () => false), timeout]);
}

/** Sends in the background. Returns false if the mail could not be handed over. */
export async function sendMail(mail: Mail): Promise<boolean> {
  if (env.NODE_ENV === 'test') {
    testOutbox.push(mail);
    return true;
  }
  if (!smtp) {
    console.log(`\n--- Email to ${mail.to}: ${mail.subject}\n${mail.text}\n---\n`);
    return true;
  }
  try {
    await smtp.sendMail({ from: env.MAIL_FROM, ...mail });
    return true;
  } catch (err) {
    logger.error({ err, subject: mail.subject }, 'Could not send email');
    return false;
  }
}
