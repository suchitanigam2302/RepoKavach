import type { Types } from 'mongoose';
import type { roles } from '../models/shared.js';

declare global {
  namespace Express {
    interface Request {
      /** Set by requireAuth. Always scope queries with auth.workspace. */
      auth?: { user: Types.ObjectId; session: Types.ObjectId; workspace: Types.ObjectId; role: (typeof roles)[number]; /** Repositories this person may not know about, see services/visibility.ts. */ hidden: Types.ObjectId[] };
    }
  }
}
