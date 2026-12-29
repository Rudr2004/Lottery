import { ERROR_CODES, type ErrorCode } from '@lottery/rules-core';
import type { ApiErrorBody } from './types';

/** A request the API refused (with its error code and details), or that never reached it. */
export class ApiFailure extends Error {
  constructor(
    readonly status: number,
    readonly body: ApiErrorBody,
  ) {
    super(body.code);
  }
  get code(): ErrorCode {
    return this.body.code;
  }
}

/** status 0: the request never got an answer (network down, server stopped). */
export const NETWORK_FAILURE = 0;

const isErrorCode = (value: unknown): value is ErrorCode => ERROR_CODES.some((c) => c === value);

/**
 * Difference between the server clock and this device's clock, from the HTTP Date header of every
 * answer. Countdowns use it, so a device with a wrong clock still shows the right time to cut-off.
 * (The server decides with the database clock; this is display only.)
 */
let clockOffsetMs = 0;
export const serverNow = (): number => Date.now() + clockOffsetMs;
export function setServerTime(iso: string): void {
  const t = new Date(iso).getTime();
  if (!Number.isNaN(t)) clockOffsetMs = t - Date.now();
}

/** Called on UNAUTHENTICATED, so the app can go back to the login screen. */
let onUnauthenticated: () => void = () => undefined;
export function setUnauthenticatedHandler(handler: () => void): void {
  onUnauthenticated = handler;
}

export async function request<T>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch {
    throw new ApiFailure(NETWORK_FAILURE, { code: 'INTERNAL_ERROR', network: true });
  }
  const date = response.headers.get('date');
  if (date) setServerTime(date);

  const text = await response.text();
  let json: unknown;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (response.ok) return json as T;

  const error = (json as { error?: unknown } | null)?.error as ApiErrorBody | undefined;
  const failure = new ApiFailure(response.status, error && isErrorCode(error.code) ? error : { code: 'INTERNAL_ERROR' });
  if (failure.code === 'UNAUTHENTICATED') onUnauthenticated();
  throw failure;
}

export const api = {
  get: <T>(url: string) => request<T>('GET', url),
  post: <T>(url: string, body?: unknown) => request<T>('POST', url, body ?? {}),
  put: <T>(url: string, body: unknown) => request<T>('PUT', url, body),
  patch: <T>(url: string, body: unknown) => request<T>('PATCH', url, body),
  delete: <T = null>(url: string) => request<T>('DELETE', url),
};
