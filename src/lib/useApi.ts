import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorMessage } from './api';
import { useRecoveries } from './connection';

export interface ApiState<T> { data: T | null; error: string; loading: boolean; reload: () => Promise<void> }

/** Loads data for a page, and again when an outage ends. Keeps showing the previous data while new data arrives. */
export function useApi<T>(url: string | null, pollMs?: (data: T) => number | null): ApiState<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(url !== null);
  const latest = useRef(0);
  const recoveries = useRecoveries();
  const poll = useRef(pollMs);
  useEffect(() => { poll.current = pollMs; });

  const reload = useCallback(async () => {
    if (!url) return;
    const request = ++latest.current;
    setLoading(true);
    try {
      const response = await api.get<T>(url);
      if (request !== latest.current) return; // a newer request replaced this one
      setData(response.data);
      setError('');
    } catch (err) {
      if (request === latest.current) setError(errorMessage(err));
    } finally {
      if (request === latest.current) setLoading(false);
    }
  }, [url]);

  useEffect(() => {
    void reload();
    return () => { latest.current++; };
  }, [reload, recoveries]);

  useEffect(() => {
    if (loading || !data) return;
    const wait = poll.current?.(data);
    if (!wait) return;
    const timer = window.setTimeout(() => void reload(), wait);
    return () => window.clearTimeout(timer);
  }, [data, error, loading, reload]);

  return { data, error, loading, reload };
}

/** Waits for a pause in typing before the value changes. */
export function useDebounced(value: string, delay = 300) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return settled;
}

/** Builds a query string, leaving out empty values and "all". */
export function query(values: Record<string, string | number | undefined>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) if (value !== undefined && value !== '' && value !== 'all') params.set(key, String(value));
  return `?${params}`;
}
