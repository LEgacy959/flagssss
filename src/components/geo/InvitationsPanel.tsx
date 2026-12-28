import { useCallback, useEffect, useState } from 'react';
import { Copy, Link2 } from 'lucide-react';
import { createInvitation, invitationLink, listInvitations, revokeInvitation } from '../../services/geoService';
import type { GeoAccess, GeoInvitation } from '../../services/geoService';
import { errorMessage, timedSignal } from './GeoGate';

export type Load<T> = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; data: T };

export const dateFormat = new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeStyle: 'short' });

export function RetryLine({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="card flex flex-wrap items-center justify-between gap-3 p-4 text-sm text-red-200">
      <span>{message}</span>
      <button type="button" className="btn btn-ghost" onClick={onRetry}>Erneut versuchen</button>
    </div>
  );
}

const STATE_LABELS: Record<GeoInvitation['state'], string> = { open: 'Offen', used: 'Angenommen', expired: 'Abgelaufen', revoked: 'Widerrufen' };

export function InvitationsPanel({ userId, access, showCreator = false }: { userId: string; access: GeoAccess; showCreator?: boolean }) {
  const [list, setList] = useState<Load<GeoInvitation[]>>({ status: 'loading' });
  const [link, setLink] = useState<{ url: string; expiresAt: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(() => {
    let active = true;
    const { signal, done } = timedSignal();
    setList({ status: 'loading' });
    listInvitations(userId, signal).then(
      (data) => { if (active) setList({ status: 'ready', data }); },
      (error: unknown) => { if (active) setList({ status: 'error', message: errorMessage(error) }); },
    ).finally(done);
    return () => { active = false; done(); };
  }, [userId]);

  useEffect(() => load(), [load]);

  const run = async (action: (signal: AbortSignal) => Promise<void>) => {
    setBusy(true);
    setMessage(null);
    const { signal, done } = timedSignal();
    try {
      await action(signal);
      load();
    } catch (error) {
      setMessage(errorMessage(error));
    } finally {
      done();
      setBusy(false);
    }
  };

  const create = () => run(async (signal) => {
    const created = await createInvitation(userId, signal);
    setLink({ url: invitationLink(created.token), expiresAt: created.expiresAt });
    setCopied(false);
  });

  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link.url);
      setCopied(true);
    } catch {
      setMessage('Kopieren ist hier nicht möglich. Markiere den Link und kopiere ihn manuell.');
    }
  };

  return (
    <section className="card space-y-4 p-5" aria-labelledby="geo-invites">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="geo-invites" className="font-display text-xl font-semibold text-white">Einladungen</h2>
          <p className="text-sm text-slate-400">Jeder Link funktioniert genau einmal, sieben Tage lang, und nur mit einem angemeldeten Konto.</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => void create()} disabled={busy || !access.invitationsEnabled}>
          <Link2 size={16} /> Einladungslink erstellen
        </button>
      </div>
      {!access.invitationsEnabled && <p role="status" className="text-sm text-amber-200">Einladungen sind derzeit vom Besitzer deaktiviert.</p>}
      {link && (
        <div className="space-y-2 rounded-xl border border-sky-300/20 bg-sky-300/[0.06] p-4">
          <label htmlFor="geo-invite-link" className="text-sm font-medium text-white">Neuer Einladungslink</label>
          <div className="flex flex-wrap gap-2">
            <input id="geo-invite-link" className="input min-w-0 flex-1 font-mono text-xs" readOnly value={link.url} onFocus={(event) => event.currentTarget.select()} />
            <button type="button" className="btn btn-ghost" onClick={() => void copy()}><Copy size={16} /> {copied ? 'Kopiert' : 'Kopieren'}</button>
          </div>
          <p className="text-xs text-slate-400">Dieser Link wird nur jetzt angezeigt. Gültig bis {dateFormat.format(new Date(link.expiresAt))}. Teile ihn nur privat.</p>
        </div>
      )}
      {message && <p role="alert" className="text-sm text-red-200">{message}</p>}
      {list.status === 'loading' && <p role="status" className="text-sm text-slate-400">Einladungen werden geladen …</p>}
      {list.status === 'error' && <RetryLine message={list.message} onRetry={load} />}
      {list.status === 'ready' && list.data.length === 0 && <p className="text-sm text-slate-500">Du hast noch keine Einladungen erstellt.</p>}
      {list.status === 'ready' && list.data.length > 0 && (
        <ul className="divide-y divide-white/[0.06]">
          {list.data.map((invitation) => (
            <li key={invitation.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm">
              <span className="text-slate-300">
                {dateFormat.format(new Date(invitation.createdAt))}
                {showCreator && invitation.createdByName ? ` · von ${invitation.createdByName}` : ''}
                {invitation.usedByName ? ` · angenommen von ${invitation.usedByName}` : ''}
              </span>
              <span className="flex items-center gap-3">
                <span className={`chip ${invitation.state === 'open' ? 'text-emerald-200' : 'text-slate-400'}`}>{STATE_LABELS[invitation.state]}</span>
                {invitation.state === 'open' && (
                  <button type="button" className="text-sm text-red-200 underline-offset-2 hover:underline disabled:opacity-50" disabled={busy} onClick={() => void run((signal) => revokeInvitation(userId, invitation.id, signal))}>
                    Widerrufen
                  </button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
