import { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Globe2, Lock } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { features } from '../../lib/features';
import { supabaseConfigured } from '../../lib/supabase';
import type { GeoAccess } from '../../services/geoService';
import { useGeoAccess } from './useGeoAccess';

export function GeoPanel({ title, children, icon = <Globe2 size={22} /> }: { title: string; children: ReactNode; icon?: ReactNode }) {
  return (
    <div className="card mx-auto max-w-xl space-y-4 p-6">
      <div className="flex items-center gap-3">
        <span className="grid h-11 w-11 place-items-center rounded-xl border border-white/[0.07] bg-white/[0.035] text-sky-100">{icon}</span>
        <h1 className="h-title">{title}</h1>
      </div>
      {children}
    </div>
  );
}

/**
 * Renders its children only for active Geo Challenge members. This is presentation only: a direct call of any
 * Geo RPC by a non-member is rejected by the server.
 */
export function GeoGate({ children }: { children: (props: { userId: string; access: GeoAccess }) => ReactNode }) {
  const { user, loading } = useAuth();
  const access = useGeoAccess();

  if (!features.geoChallenge) {
    return <GeoPanel title="Geo Challenge"><p className="text-slate-400">Geo Challenge ist noch nicht freigeschaltet.</p></GeoPanel>;
  }
  if (!supabaseConfigured) {
    return <GeoPanel title="Geo Challenge"><p className="text-slate-400">Geo Challenge braucht die Online-Funktionen, die in dieser Version nicht eingerichtet sind.</p></GeoPanel>;
  }
  if (loading || (user && !user.is_anonymous && access.status === 'loading')) {
    return <p role="status" className="text-sm text-slate-400">Zugang wird geprüft …</p>;
  }
  if (!user || user.is_anonymous) {
    return (
      <GeoPanel title="Geo Challenge" icon={<Lock size={22} />}>
        <p className="text-slate-400">Geo Challenge ist ein privater Spielmodus. Melde dich mit einem regulären Konto an, um ihn zu nutzen oder eine Einladung anzunehmen.</p>
        <Link to="/auth" className="btn btn-primary">Anmelden</Link>
      </GeoPanel>
    );
  }
  if (access.status === 'error') {
    return (
      <GeoPanel title="Geo Challenge">
        <p role="alert" className="text-red-200">{access.message}</p>
        <button type="button" className="btn btn-ghost" onClick={access.retry}>Erneut versuchen</button>
      </GeoPanel>
    );
  }
  if (access.status !== 'ready' || !access.access.member) {
    return (
      <GeoPanel title="Kein Zugang" icon={<Lock size={22} />}>
        <p className="text-slate-400">Geo Challenge ist nur auf Einladung verfügbar. Wenn dir jemand einen Einladungslink geschickt hat, öffne ihn, während du angemeldet bist.</p>
        <Link to="/" className="btn btn-ghost">Zur Startseite</Link>
      </GeoPanel>
    );
  }
  return <>{children({ userId: user.id, access: access.access })}</>;
}

/** Abort signal with a timeout, for one request. */
export function timedSignal(ms = 10_000): { signal: AbortSignal; done: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return { signal: controller.signal, done: () => clearTimeout(timer) };
}

export function errorMessage(error: unknown, fallback = 'Die Anfrage ist fehlgeschlagen. Bitte versuche es erneut.'): string {
  if (error instanceof DOMException && error.name === 'AbortError') return 'Der Server antwortet gerade nicht. Bitte versuche es erneut.';
  return error instanceof Error && error.message ? error.message : fallback;
}
