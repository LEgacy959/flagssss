import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { features } from '../../lib/features';
import { supabaseConfigured } from '../../lib/supabase';
import { fetchGeoAccess } from '../../services/geoService';
import type { GeoAccess } from '../../services/geoService';

export type GeoAccessState =
  | { status: 'unavailable' }
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; access: GeoAccess };

/** One request per account, shared by the navigation and the Geo pages; invalidated after joining. */
const cache = new Map<string, Promise<GeoAccess>>();
const listeners = new Set<() => void>();

export function invalidateGeoAccess(userId?: string) {
  if (userId) cache.delete(userId);
  else cache.clear();
  for (const listener of listeners) listener();
}

function load(userId: string): Promise<GeoAccess> {
  let pending = cache.get(userId);
  if (!pending) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    pending = fetchGeoAccess(userId, controller.signal).finally(() => clearTimeout(timer));
    pending.catch(() => cache.delete(userId));
    cache.set(userId, pending);
  }
  return pending;
}

/**
 * Whether the signed-in account may use Geo Challenge. Only decides what the UI shows: every Geo RPC checks the
 * membership again on the server.
 */
export function useGeoAccess(): GeoAccessState & { retry: () => void } {
  const { user, loading } = useAuth();
  const userId = user && !user.is_anonymous ? user.id : null;
  const enabled = features.geoChallenge && supabaseConfigured;
  const [state, setState] = useState<GeoAccessState>({ status: enabled && userId ? 'loading' : 'unavailable' });
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const listener = () => setVersion((v) => v + 1);
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }, []);

  useEffect(() => {
    if (!enabled || loading || !userId) {
      setState({ status: loading && enabled ? 'loading' : 'unavailable' });
      return;
    }
    let active = true;
    setState({ status: 'loading' });
    load(userId).then(
      (access) => { if (active) setState({ status: 'ready', access }); },
      (error: unknown) => { if (active) setState({ status: 'error', message: error instanceof Error ? error.message : 'Zugang konnte nicht geprüft werden.' }); },
    );
    // Ignore results that arrive after sign-out or an account switch.
    return () => { active = false; };
  }, [enabled, loading, userId, version]);

  const retry = useCallback(() => {
    if (userId) invalidateGeoAccess(userId);
  }, [userId]);

  return { ...state, retry };
}
