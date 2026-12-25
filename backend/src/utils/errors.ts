/** An error that is safe to show to the user. Anything else becomes a generic 500. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

/** Something that may work if it is done again later, such as a download that was cut off. */
export class TemporaryError extends Error {}

const temporaryCodes = ['github_unreachable', 'github_error', 'docker_unavailable'];
export function isTemporary(err: unknown): boolean {
  if (err instanceof TemporaryError || (err instanceof ApiError && temporaryCodes.includes(err.code))) return true;
  return err instanceof Error && err.cause !== undefined && isTemporary(err.cause);
}

export const badRequest = (message: string, details?: unknown) => new ApiError(400, 'bad_request', message, details);
export const unauthorized = (message = 'Please sign in.') => new ApiError(401, 'unauthorized', message);
export const forbidden = (message = 'You do not have permission to do that.') => new ApiError(403, 'forbidden', message);
export const notFound = (what = 'Resource') => new ApiError(404, 'not_found', `${what} not found.`);
export const databaseUnavailable = () => new ApiError(503, 'unavailable', 'The database is not answering. Please try again in a moment.');
export const conflict = (message: string) => new ApiError(409, 'conflict', message);
