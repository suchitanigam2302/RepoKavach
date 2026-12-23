import axios, { AxiosError, type InternalAxiosRequestConfig } from 'axios';

/** The access token lives only in memory. The browser keeps the refresh cookie, which scripts cannot read. */
let accessToken: string | null = null;
let onSignedOut: () => void = () => {};

export const setAccessToken = (token: string | null) => { accessToken = token; };
export const setSignedOutHandler = (handler: () => void) => { onSignedOut = handler; };

export const api = axios.create({ baseURL: '/api/v1', timeout: 30_000 });

api.interceptors.request.use((config) => {
  if (accessToken) config.headers.Authorization = `Bearer ${accessToken}`;
  return config;
});

let refreshing: Promise<string> | null = null;

/** Gets a new access token. Simultaneous callers share one request. */
export function refreshAccessToken(): Promise<string> {
  refreshing ??= axios
    .post<{ accessToken: string }>('/api/v1/auth/refresh', null, { timeout: 30_000 })
    .then(({ data }) => (accessToken = data.accessToken))
    .finally(() => { refreshing = null; });
  return refreshing;
}

const isUnauthorized = (error: unknown) => error instanceof AxiosError && error.response?.status === 401;

api.interceptors.response.use(undefined, async (error: AxiosError) => {
  const request = error.config as (InternalAxiosRequestConfig & { retried?: boolean }) | undefined;
  if (!isUnauthorized(error) || !request || request.retried || request.url?.startsWith('/auth/')) throw error;
  request.retried = true;
  try {
    await refreshAccessToken();
  } catch (refreshError) {
    if (isUnauthorized(refreshError)) onSignedOut(); // a network failure should not sign anyone out
    throw error;
  }
  return api(request);
});

interface ErrorBody { error?: { code?: string; message?: string; details?: { field: string; message: string }[] } }

const bodyOf = (error: unknown) => (error instanceof AxiosError ? (error.response?.data as ErrorBody | undefined)?.error : undefined);

export const errorCode = (error: unknown) => bodyOf(error)?.code;

export function errorMessage(error: unknown): string {
  const body = bodyOf(error);
  return body?.details?.[0]?.message ?? body?.message ?? 'Could not reach the OSEC server. Please try again.';
}
