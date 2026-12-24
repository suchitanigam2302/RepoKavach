import { z } from 'zod';
import { badRequest } from './errors.js';

/** Checks untrusted input against a schema and returns it with the right types. */
export function parse<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  throw badRequest(
    'Some of the submitted values are not valid.',
    result.error.issues.map((issue) => ({ field: issue.path.join('.'), message: issue.message })),
  );
}

export const objectId = z.string().regex(/^[0-9a-f]{24}$/i, 'Invalid id');

export const branchName = z.string().min(1).max(255).regex(/^(?!-)[^\s~^:?*[\\\p{Cc}]+$/u, 'Invalid branch name');
export const commitSha = z.string().regex(/^[0-9a-f]{40}$/, 'Invalid commit');

export const pagination = z.object({
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
