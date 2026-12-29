import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Keep polling until condition() returns true, or fail after timeoutMs. */
export async function waitFor(
  condition: () => boolean | Promise<boolean>,
  label = 'condition',
  timeoutMs = 5000,
  intervalMs = 15,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await condition()) return;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}`);
    await sleep(intervalMs);
  }
}

export function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export interface FetchCall {
  url: URL;
  init: RequestInit | undefined;
}

/** A typed fetch fake that records every call. */
export function makeFetchSpy(
  handler: (url: URL, init?: RequestInit) => Response | Promise<Response>,
): { fetchImpl: typeof fetch; calls: FetchCall[] } {
  const calls: FetchCall[] = [];
  const fake = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const text = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(text);
    calls.push({ url, init });
    return handler(url, init);
  };
  return { fetchImpl: fake as unknown as typeof fetch, calls };
}

export function headerValue(init: RequestInit | undefined, name: string): string | null {
  const headers = init?.headers;
  if (!headers) return null;
  if (headers instanceof Headers) return headers.get(name);
  if (Array.isArray(headers)) {
    const found = headers.find(([key]) => key.toLowerCase() === name.toLowerCase());
    return found ? found[1] : null;
  }
  const record = headers as Record<string, string>;
  const key = Object.keys(record).find((candidate) => candidate.toLowerCase() === name.toLowerCase());
  return key ? (record[key] ?? null) : null;
}

export function makeTempDir(tag = 'test'): { dir: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), `lilt-${tag}-`));
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

/** A throwaway Discord IPC pipe prefix (named pipe on Windows, socket in a temp dir elsewhere). */
export function makeTestPipePrefix(tag: string): { prefix: string; cleanup: () => void } {
  const dir = process.platform === 'win32' ? '' : mkdtempSync(join(tmpdir(), 'lilt-ipc-'));
  const suffix = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const prefix = process.platform === 'win32'
    ? `\\\\.\\pipe\\lilt-${tag}-${suffix}-`
    : join(dir, 'discord-ipc-');
  return {
    prefix,
    cleanup: () => {
      if (dir) rmSync(dir, { recursive: true, force: true });
    },
  };
}
