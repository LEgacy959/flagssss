import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { X } from 'lucide-react';
import { authErrorMessage } from '../lib/authErrors';
import { features } from '../lib/features';
import { supabase } from '../lib/supabase';
import { actOnDuel, listDuelsWithClient } from '../services/duelService';
import type { DuelState } from '../services/duelService';
import { accountClient } from '../services/friendsService';

function readDismissed(userId: string): Set<string> {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(`flagora-duel-dismissed:${userId}`) ?? '[]');
    return new Set(Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []);
  } catch (error) {
    console.warn('Geschlossene Duelleinladungen konnten nicht geladen werden.', error);
    return new Set();
  }
}

function saveDismissed(userId: string, ids: Set<string>) {
  try {
    sessionStorage.setItem(`flagora-duel-dismissed:${userId}`, JSON.stringify([...ids]));
  } catch (error) {
    console.warn('Geschlossene Duelleinladungen konnten nicht gespeichert werden.', error);
  }
}

export function useDuelNotifications(userId: string | null, accessToken: string | null) {
  const navigate = useNavigate();
  const [state, setState] = useState<{ userId: string; pending: DuelState[] }>({ userId: '', pending: [] });
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const operation = useRef<AbortController | null>(null);
  const generation = useRef(0);
  const active = useRef<{ userId: string; controller: AbortController; refresh: () => Promise<void> } | null>(null);

  useEffect(() => {
    setState({ userId: userId ?? '', pending: [] });
    setDismissed(userId ? readDismissed(userId) : new Set());
    setError(null);
    setConnectionError(null);
    setBusy(false);
    if (!userId || !accessToken || !features.friendsBackend || !supabase) return;

    const client = supabase;
    const controller = new AbortController();
    let account: ReturnType<typeof accountClient> | null = null;
    let expiryTimer: number | undefined;
    const refresh = async () => {
      if (operation.current === controller) return;
      const request = ++generation.current;
      try {
        if (!account) account = accountClient(userId);
        const accountConnection = await account;
        const duels = await listDuelsWithClient(accountConnection, controller.signal);
        if (controller.signal.aborted || request !== generation.current) return;
        const pending = duels.filter((duel) => duel.status === 'pending' && !duel.is_challenger);
        setState({ userId, pending });
        window.clearTimeout(expiryTimer);
        const deadlines = pending.map((duel) => Date.parse(duel.created_at) + 120000 - Date.parse(duel.server_now))
          .filter(Number.isFinite);
        if (deadlines.length) expiryTimer = window.setTimeout(() => { void refresh(); }, Math.max(100, Math.min(...deadlines) + 50));
        setError(null);
      } catch (failure) {
        account = null;
        if (!controller.signal.aborted && request === generation.current) {
          setError(`Duelleinladungen konnten nicht aktualisiert werden: ${authErrorMessage(failure)}`);
        }
      }
    };
    active.current = { userId, controller, refresh };
    const channel = client.channel(`duel-notifications:${userId}`)
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'friend_duel_notifications', filter: `user_id=eq.${userId}`,
      }, () => { void refresh(); })
      .subscribe((status) => {
        if (controller.signal.aborted) return;
        if (status === 'SUBSCRIBED') {
          setConnectionError(null);
          void refresh();
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          setConnectionError('Echtzeit für Duelleinladungen ist nicht verfügbar; Einladungen werden regelmäßig aktualisiert.');
        }
      });
    void refresh();
    const interval = window.setInterval(() => { void refresh(); }, 15000);
    const onFocus = () => { void refresh(); };
    window.addEventListener('focus', onFocus);
    return () => {
      controller.abort();
      generation.current += 1;
      if (operation.current === controller) operation.current = null;
      active.current = null;
      window.clearInterval(interval);
      window.clearTimeout(expiryTimer);
      window.removeEventListener('focus', onFocus);
      void client.removeChannel(channel);
    };
  }, [userId, accessToken]);

  const pending = state.userId === userId ? state.pending : [];
  const invitation = pending.find((duel) => !dismissed.has(duel.id));

  function dismiss(id: string) {
    if (!userId) return;
    const next = new Set(dismissed).add(id);
    setDismissed(next);
    saveDismissed(userId, next);
  }

  async function respond(duel: DuelState, action: 'accept' | 'decline') {
    const context = active.current;
    if (!userId || !context || context.userId !== userId || operation.current === context.controller) return;
    operation.current = context.controller;
    generation.current += 1;
    setBusy(true);
    setError(null);
    let actionError: string | null = null;
    try {
      await actOnDuel(userId, duel.id, action, context.controller.signal);
      if (context.controller.signal.aborted) return;
      setState((current) => current.userId === userId
        ? { ...current, pending: current.pending.filter((item) => item.id !== duel.id) }
        : current);
      dismiss(duel.id);
      if (action === 'accept') navigate(`/duels/${duel.id}`);
    } catch (failure) {
      if (!context.controller.signal.aborted) actionError = `Duellaktion fehlgeschlagen: ${authErrorMessage(failure)}`;
    } finally {
      if (operation.current === context.controller) operation.current = null;
      if (!context.controller.signal.aborted) {
        setBusy(false);
        await context.refresh();
        if (actionError && !context.controller.signal.aborted) setError(actionError);
      }
    }
  }

  return { hasPending: pending.length > 0, invitation, dismiss, respond, busy, error, connectionError };
}

type Notifications = ReturnType<typeof useDuelNotifications>;

export function DuelNotificationPopup({ notifications }: { notifications: Notifications }) {
  const { invitation, dismiss, respond, busy, error, connectionError } = notifications;
  if (!invitation && !error && !connectionError) return null;
  return (
    <aside aria-label="Duelleinladungen" className="fixed right-4 top-20 z-50 w-[calc(100%-2rem)] max-w-sm space-y-2" aria-live="polite">
      {invitation && (
        <div className="card space-y-3 border-sky-300/20 p-4 shadow-xl">
          <div className="flex items-start justify-between gap-3">
            <p className="text-sm text-slate-200"><strong className="text-white">{invitation.opponent_name}</strong> hat dich zu einem 1v1-Duell herausgefordert.</p>
            <button type="button" aria-label="Einladung schließen" className="rounded-lg p-2 text-slate-400 hover:text-white" disabled={busy} onClick={() => dismiss(invitation.id)}><X size={18} /></button>
          </div>
          <div className="flex gap-2">
            <button type="button" className="btn btn-primary flex-1" disabled={busy} onClick={() => void respond(invitation, 'accept')}>Annehmen</button>
            <button type="button" className="btn btn-secondary flex-1" disabled={busy} onClick={() => void respond(invitation, 'decline')}>Ablehnen</button>
          </div>
        </div>
      )}
      {error && <p role="alert" className="card border-rose-300/15 p-3 text-sm text-rose-200">{error}</p>}
      {connectionError && <p role="alert" className="card border-amber-300/15 p-3 text-sm text-amber-200">{connectionError}</p>}
    </aside>
  );
}
