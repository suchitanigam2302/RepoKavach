import type { Request } from 'express';
import { User } from '../models/index.js';
import { badRequest } from '../utils/errors.js';
import { verifyPassword } from '../utils/password.js';
import { logSecurity, type SecurityEvent } from './activity.js';

/** Asks for the password again before a sensitive change. `event` and `what` describe the change that is refused if it is wrong. */
export async function checkPassword(req: Request, password: string, event: SecurityEvent, what: string) {
  const user = await User.findById(req.auth!.user).select('+passwordHash');
  if (await verifyPassword(password, user?.passwordHash)) return;
  await logSecurity(req, req.auth!.user, event, 'failure', `failed to ${what}:`, 'wrong current password', req.auth!.workspace);
  throw badRequest('Your current password is not correct.');
}
