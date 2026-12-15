import { useCallback, useEffect, useRef, useState } from 'react';
import type { Snapshot } from '../shared/public.ts';

class RequestError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

async function request(path: string, body?: object, signal?: AbortSignal): Promise<Snapshot> {
  const response = await fetch('/api/' + path, {
    method: body ? 'POST' : 'GET',
    ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
    cache: 'no-store',
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(11_000)]) : AbortSignal.timeout(11_000),
  });
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const safe = typeof data === 'object' && data !== null && 'error' in data && typeof data.error === 'string' ? data.error : null;
    throw new RequestError(safe || 'The workbench could not respond. Try again.', response.status);
  }
  if (typeof data !== 'object' || data === null || !('game' in data) || !('queue' in data)) {
    throw new RequestError('The workbench returned an unreadable response.', response.status);
  }
  return data as Snapshot;
}

function message(error: unknown): string {
  return error instanceof RequestError ? error.message : 'Could not reach the workbench. Check the connection and try again.';
}

function isGenerating(snapshot: Snapshot | null): boolean {
  return snapshot?.queue.status === 'generating' || snapshot?.queue.background?.status === 'generating';
}

export function useWorkshop() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [busy, setBusy] = useState<string | null>('session');
  const [error, setError] = useState('');
  const current = useRef<Snapshot | null>(null);
  const operation = useRef<AbortController | null>(null);
  const version = useRef(0);

  const publish = useCallback((next: Snapshot) => {
    current.current = next;
    setSnapshot(next);
  }, []);

  const connect = useCallback(async () => {
    if (operation.current) return false;
    const controller = new AbortController();
    operation.current = controller;
    version.current++;
    setBusy('session');
    setError('');
    try {
      const next = await request('session', {}, controller.signal);
      if (controller.signal.aborted) return false;
      publish(next);
      return true;
    } catch (e) {
      if (!controller.signal.aborted) setError(message(e));
      return false;
    } finally {
      if (operation.current === controller) {
        operation.current = null;
        setBusy(null);
      }
    }
  }, [publish]);

  useEffect(() => {
    void connect();
    return () => { operation.current?.abort(); operation.current = null; };
  }, [connect]);

  const generating = isGenerating(snapshot);
  const mode = snapshot?.mode;
  useEffect(() => {
    if (mode !== 'live' && !generating) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      if (controller.signal.aborted) return;
      const start = version.current;
      if (!operation.current && !document.hidden) {
        try {
          const next = await request('state', undefined, controller.signal);
          if (start === version.current && !operation.current && !controller.signal.aborted) publish(next);
        } catch { /* A later poll retries; a failed mutation is displayed independently. */ }
      }
      if (!controller.signal.aborted) timer = setTimeout(poll, isGenerating(current.current) ? 900 : 3_500);
    }
    timer = setTimeout(poll, generating ? 900 : 3_500);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [publish, mode, generating]);

  async function mutate(path: string, fields: object = {}, key = path): Promise<boolean> {
    const initial = current.current;
    if (!initial || operation.current) return false;
    const controller = new AbortController();
    operation.current = controller;
    version.current++;
    setBusy(key);
    setError('');
    try {
      const next = await request(path, { puzzleId: initial.game.scene.id, ...fields }, controller.signal);
      if (!controller.signal.aborted) publish(next);
      return !controller.signal.aborted;
    } catch (e) {
      if (controller.signal.aborted) return false;
      setError(message(e));
      if (e instanceof RequestError && [401, 404, 409, 410].includes(e.status)) {
        try { publish(await request('state', undefined, controller.signal)); } catch {
          // Re-establish a TTL-expired session only when explicitly requested.
        }
      }
      return false;
    } finally {
      if (operation.current === controller) {
        operation.current = null;
        setBusy(null);
      }
    }
  }

  return { snapshot, busy, error, clearError: () => setError(''), connect, mutate };
}
