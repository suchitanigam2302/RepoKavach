import type { Types } from 'mongoose';
import type { organizationPermissions, organizationRoles, roles } from '../models/shared.js';

declare global {
  namespace Express {
    interface Request {
      /** Set by requireAuth. Always scope queries with auth.workspace. */
      ci?: import('../services/apiKeys.js').KeyAuth; // a build server instead of a person
      auth?: { user: Types.ObjectId; session: Types.ObjectId; /** The organization of that workspace. */ organization: Types.ObjectId; organizationRole: (typeof organizationRoles)[number]; /** What they may do for the organization. */ permissions: readonly (typeof organizationPermissions)[number][]; workspace: Types.ObjectId; role: (typeof roles)[number]; /** Repositories this person may not know about, see services/visibility.ts. */ hidden: Types.ObjectId[] };
    }
  }
}
