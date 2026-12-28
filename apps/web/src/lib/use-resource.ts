import { useCallback, useEffect, useRef, useState } from 'react';

export interface Resource<T> {
  readonly data: T | undefined;
  readonly error: unknown;
  readonly loading: boolean;
  readonly reload: () => void;
}

export interface ResourceOptions {
  /** Reload every this many ms while the page is visible (monitoring screens: sold vs limits, winners). */
  readonly refreshMs?: number;
}

/**
 * Loads data and reloads when `key` changes (and every `refreshMs`, if given). Answers from an older request are ignored, so a slow
 * answer never overwrites a newer one.
 */
export function useResource<T>(load: () => Promise<T>, key: string, options: ResourceOptions = {}): Resource<T> {
  const [tick, setTick] = useState(0);
  const { refreshMs } = options;
  useEffect(() => {
    if (!refreshMs) return;
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') setTick((n) => n + 1);
    }, refreshMs);
    return () => clearInterval(id);
  }, [refreshMs]);
  const token = `${key}#${tick}`;
  // The answer remembers which request it belongs to; while it is not the current one we are loading.
  const [settled, setSettled] = useState<{ token: string; data: T | undefined; error: unknown } | null>(null);
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  });

  useEffect(() => {
    let current = true;
    loadRef.current().then(
      (value) => {
        if (current) setSettled({ token, data: value, error: undefined });
      },
      (reason: unknown) => {
        if (current) setSettled((previous) => ({ token, data: previous?.data, error: reason }));
      },
    );
    return () => {
      current = false;
    };
  }, [token]);

  const reload = useCallback(() => setTick((n) => n + 1), []);
  return { data: settled?.data, error: settled?.token === token ? settled.error : undefined, loading: settled?.token !== token, reload };
}
