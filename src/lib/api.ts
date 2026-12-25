import axios, { AxiosError, type InternalAxiosRequestConfig } from 'axios';
import { noticeOutage } from './connection';

/** The access token lives only in memory. The browser keeps the refresh cookie, which scripts cannot read. */
let accessToken: string | null = null;
let onSignedOut: () => void = () => {};
let onForbidden: () => void = () => {};
let workspace: string | null = null;
let onWorkspaceChanged: () => void = () => {};

export const setAccessToken = (token: string | null) => { accessToken = token; };
export const setSignedOutHandler = (handler: () => void) => { onSignedOut = handler; };

/** Called when the server refuses a request, because the role may have changed since the page was opened. */
export const setForbiddenHandler = (handler: () => void) => { onForbidden = handler; };

/** The workspace this tab shows. The server refuses a request if another tab has switched to a different one, so nothing happens in the wrong place. */
export const setShownWorkspace = (id: string | null) => { workspace = id; };
export const setWorkspaceChangedHandler = (handler: () => void) => { onWorkspaceChanged = handler; };

export const api = axios.create({ baseURL: '/api/v1', timeout: 30_000 });

api.interceptors.request.use((config) => {
  if (accessToken) config.headers.Authorization = `Bearer ${accessToken}`;
  if (workspace) config.headers['X-Workspace'] = workspace;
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
  noticeOutage(error);
  if (error.response?.status === 403 && accessToken) onForbidden();
  if (errorCode(error) === 'workspace_changed') onWorkspaceChanged();
  const request = error.config as (InternalAxiosRequestConfig & { retried?: boolean }) | undefined;
  if (!isUnauthorized(error) || !request || request.retried || request.url?.startsWith('/auth/')) throw error;
  request.retried = true;
  try {
    await refreshAccessToken();
  } catch (refreshError) {
    if (isUnauthorized(refreshError)) onSignedOut(); // a network failure should not sign anyone out
    noticeOutage(refreshError);
    throw error;
  }
  return api(request);
});

interface ErrorBody { error?: { code?: string; message?: string; details?: { field: string; message: string }[] } }

const bodyOf = (error: unknown) => (error instanceof AxiosError ? (error.response?.data as ErrorBody | undefined)?.error : undefined);

export const errorCode = (error: unknown) => bodyOf(error)?.code;

export function errorMessage(error: unknown): string {
  const body = bodyOf(error);
  return body?.details?.[0]?.message ?? body?.message ?? 'Could not reach the RepoKavach server. Please try again.';
}

/** Saves a file from the API. A plain link would not carry the sign-in token. With a body it is sent as a POST request. */
export async function download(path: string, body?: object) {
  let response;
  try {
    response = await api.request<Blob>({ url: path, method: body ? 'post' : 'get', data: body, responseType: 'blob', timeout: body ? 600_000 : 120_000 });
  } catch (error) {
    // The error arrives as a file too. Turn it back into a readable message.
    if (error instanceof AxiosError && error.response?.data instanceof Blob) error.response.data = JSON.parse(await error.response.data.text());
    throw error;
  }
  const name = /filename="?([^";]+)"?/.exec(String(response.headers['content-disposition']))?.[1] ?? 'repokavach-download';
  const link = document.createElement('a');
  link.href = URL.createObjectURL(response.data);
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}
