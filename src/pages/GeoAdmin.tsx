import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Crown } from 'lucide-react';
import { GeoGate, GeoPanel, errorMessage, timedSignal } from '../components/geo/GeoGate';
import { GoogleLocationTool } from '../components/geo/GoogleLocationTool';
import { InvitationsPanel, RetryLine } from '../components/geo/InvitationsPanel';
import type { Load } from '../components/geo/InvitationsPanel';
import { googleMapsKey } from '../components/geo/googleMaps';
import { invalidateGeoAccess } from '../components/geo/useGeoAccess';
import { GEO_CONTINENTS, continentLabel } from '../lib/geo/config';
import { fetchLocations, listMembers, memberAction, setLocationActive, updateOwnerSettings } from '../services/geoService';
import type { GeoAccess, GeoLocationOverview, GeoMember } from '../services/geoService';

/** Owner administration. The page is hidden for members; every action is checked again by geo_owner(). */
export default function GeoAdmin() {
  return (
    <GeoGate>
      {({ userId, access }) => access.role === 'owner'
        ? <AdminContent key={userId} userId={userId} access={access} />
        : <GeoPanel title="Kein Zugang"><p className="text-slate-400">Nur der Besitzer kann Geo Challenge verwalten.</p><Link to="/geo" className="btn btn-ghost">Zurück</Link></GeoPanel>}
    </GeoGate>
  );
}

const STATUS_LABELS: Record<GeoMember['status'], string> = { active: 'Aktiv', removed: 'Entfernt', banned: 'Gesperrt' };

function useLoad<T>(load: (signal: AbortSignal) => Promise<T>) {
  const [state, setState] = useState<Load<T>>({ status: 'loading' });
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let active = true;
    const { signal, done } = timedSignal();
    setState({ status: 'loading' });
    load(signal).then(
      (data) => { if (active) setState({ status: 'ready', data }); },
      (error: unknown) => { if (active) setState({ status: 'error', message: errorMessage(error) }); },
    ).finally(done);
    return () => { active = false; done(); };
  }, [load, version]);
  return [state, useCallback(() => setVersion((v) => v + 1), [])] as const;
}

function AdminContent({ userId, access }: { userId: string; access: GeoAccess }) {
  const [members, reloadMembers] = useLoad(useCallback((signal: AbortSignal) => listMembers(userId, signal), [userId]));
  const [locations, reloadLocations] = useLoad(useCallback((signal: AbortSignal) => fetchLocations(userId, signal), [userId]));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ userId: string; action: 'remove' | 'ban' } | null>(null);

  const run = async (action: (signal: AbortSignal) => Promise<void>, after: () => void) => {
    setBusy(true);
    setMessage(null);
    const { signal, done } = timedSignal();
    try {
      await action(signal);
      after();
    } catch (error) {
      setMessage(errorMessage(error));
    } finally {
      done();
      setBusy(false);
      setConfirm(null);
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <header>
        <p className="eyebrow">Geo Challenge</p>
        <h1 className="h-title mt-2 flex items-center gap-3"><Crown className="text-amber-200" /> Verwaltung</h1>
      </header>
      {message && <p role="alert" className="text-sm text-red-200">{message}</p>}

      <section className="card space-y-3 p-5" aria-labelledby="geo-admin-invites">
        <h2 id="geo-admin-invites" className="font-display text-xl font-semibold text-white">Einladungen</h2>
        <p className="text-sm text-slate-400">Derzeit sind Einladungen {access.invitationsEnabled ? 'aktiviert' : 'deaktiviert'}.</p>
        <div className="flex flex-wrap gap-2">
          {access.invitationsEnabled ? (
            <>
              <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void run((s) => updateOwnerSettings(userId, false, false, s), () => invalidateGeoAccess(userId))}>Einladungen deaktivieren</button>
              <button type="button" className="btn btn-ghost text-red-200" disabled={busy} onClick={() => void run((s) => updateOwnerSettings(userId, false, true, s), () => invalidateGeoAccess(userId))}>Deaktivieren und alle offenen widerrufen</button>
            </>
          ) : (
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void run((s) => updateOwnerSettings(userId, true, false, s), () => invalidateGeoAccess(userId))}>Einladungen aktivieren</button>
          )}
        </div>
      </section>

      <section className="card space-y-3 p-5" aria-labelledby="geo-admin-members">
        <h2 id="geo-admin-members" className="font-display text-xl font-semibold text-white">Mitglieder</h2>
        {members.status === 'loading' && <p role="status" className="text-sm text-slate-400">Mitglieder werden geladen …</p>}
        {members.status === 'error' && <RetryLine message={members.message} onRetry={reloadMembers} />}
        {members.status === 'ready' && (
          <ul className="divide-y divide-white/[0.06]">
            {members.data.map((member) => (
              <li key={member.userId} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm">
                <span className="text-slate-200">
                  {member.username}
                  <span className="ml-2 text-xs text-slate-500">{member.role === 'owner' ? 'Besitzer' : member.invitedByName ? `eingeladen von ${member.invitedByName}` : ''}</span>
                </span>
                <span className="flex flex-wrap items-center gap-2">
                  <span className={`chip ${member.status === 'active' ? 'text-emerald-200' : member.status === 'banned' ? 'text-red-200' : 'text-slate-400'}`}>{STATUS_LABELS[member.status]}</span>
                  {member.role !== 'owner' && confirm?.userId === member.userId ? (
                    <>
                      <button type="button" className="btn btn-ghost min-h-9 text-red-200" disabled={busy} onClick={() => void run((s) => memberAction(userId, member.userId, confirm.action, s), reloadMembers)}>
                        {confirm.action === 'ban' ? 'Wirklich sperren' : 'Wirklich entfernen'}
                      </button>
                      <button type="button" className="btn btn-ghost min-h-9" onClick={() => setConfirm(null)}>Abbrechen</button>
                    </>
                  ) : member.role !== 'owner' && (
                    <>
                      {member.status === 'active' && <button type="button" className="btn btn-ghost min-h-9" disabled={busy} onClick={() => setConfirm({ userId: member.userId, action: 'remove' })}>Entfernen</button>}
                      {member.status !== 'banned' && <button type="button" className="btn btn-ghost min-h-9" disabled={busy} onClick={() => setConfirm({ userId: member.userId, action: 'ban' })}>Sperren</button>}
                      {member.status === 'banned' && <button type="button" className="btn btn-ghost min-h-9" disabled={busy} onClick={() => void run((s) => memberAction(userId, member.userId, 'unban', s), reloadMembers)}>Entsperren</button>}
                    </>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
        <p className="text-xs text-slate-500">Entfernen beendet offene Spiele des Mitglieds und widerruft seine Einladungen. Gesperrte Konten können keine Einladung mehr annehmen.</p>
      </section>

      <InvitationsPanel userId={userId} access={access} showCreator />

      <section className="card space-y-4 p-5" aria-labelledby="geo-admin-locations">
        <h2 id="geo-admin-locations" className="font-display text-xl font-semibold text-white">Standorte</h2>
        {locations.status === 'loading' && <p role="status" className="text-sm text-slate-400">Standorte werden geladen …</p>}
        {locations.status === 'error' && <RetryLine message={locations.message} onRetry={reloadLocations} />}
        {locations.status === 'ready' && <LocationTable data={locations.data} />}
        {googleMapsKey() ? (
          <>
            <h3 className="font-display text-lg font-semibold text-white">Street-View-Standort hinzufügen</h3>
            <GoogleLocationTool userId={userId} onSaved={reloadLocations} />
          </>
        ) : (
          <p className="text-sm text-slate-400">Ohne Google-Maps-Schlüssel lassen sich nur die Teststandorte nutzen.</p>
        )}
        {locations.status === 'ready' && locations.data.recent.length > 0 && (
          <ul className="divide-y divide-white/[0.06] text-sm">
            {locations.data.recent.map((location) => (
              <li key={location.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="text-slate-300">{continentLabel(location.continent)} · {location.lat.toFixed(4)}, {location.lng.toFixed(4)} · {Math.round(location.heading)}°</span>
                <button type="button" className="btn btn-ghost min-h-9" disabled={busy} onClick={() => void run((s) => setLocationActive(userId, location.id, !location.active, s), reloadLocations)}>
                  {location.active ? 'Deaktivieren' : 'Aktivieren'}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function LocationTable({ data }: { data: GeoLocationOverview }) {
  const count = (provider: 'google' | 'mock', continent: string) => data.counts.find((c) => c.provider === provider && c.continent === continent)?.active ?? 0;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Aktive Standorte pro Kontinent</caption>
        <thead className="text-xs uppercase tracking-[0.12em] text-slate-500">
          <tr><th scope="col" className="py-2">Kontinent</th><th scope="col">Street View</th><th scope="col">Test</th></tr>
        </thead>
        <tbody className="divide-y divide-white/[0.06]">
          {GEO_CONTINENTS.map((c) => (
            <tr key={c.id}><th scope="row" className="py-2 font-normal text-slate-300">{c.label}</th><td className="tabular-nums text-white">{count('google', c.id)}</td><td className="tabular-nums text-slate-400">{count('mock', c.id)}</td></tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
