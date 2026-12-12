import { FormEvent, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Search, Users } from 'lucide-react';
import { Avatar } from '../components/Avatar';
import { useAuth } from '../context/AuthContext';
import { authErrorMessage } from '../lib/authErrors';
import { features } from '../lib/features';
import { changeFriend, listFriends, searchFriends } from '../services/friendsService';
import type { FriendAction, FriendProfile } from '../services/friendsService';

type Tab = 'friends' | 'requests' | 'search';

const ACTIONS: Record<FriendProfile['relationship'], { action: FriendAction; label: string }[]> = {
  none: [{ action: 'send', label: 'Anfrage senden' }, { action: 'block', label: 'Blockieren' }],
  incoming: [{ action: 'accept', label: 'Annehmen' }, { action: 'decline', label: 'Ablehnen' }, { action: 'block', label: 'Blockieren' }],
  outgoing: [{ action: 'cancel', label: 'Zurückziehen' }, { action: 'block', label: 'Blockieren' }],
  friends: [{ action: 'remove', label: 'Entfernen' }, { action: 'block', label: 'Blockieren' }],
  blocked: [{ action: 'unblock', label: 'Blockierung aufheben' }],
};

export default function Friends() {
  const { user, loading } = useAuth();
  if (loading) return <p role="status" className="text-sm text-slate-400">Konto wird geladen …</p>;
  if (!features.friendsBackend) return <FriendsPreview signedIn={Boolean(user && !user.is_anonymous)} />;
  if (!user || user.is_anonymous) {
    return (
      <div className="card mx-auto max-w-xl space-y-4 p-6">
        <h1 className="h-title">Freunde</h1>
        <p className="text-slate-400">Melde dich mit einem regulären Konto an oder registriere dich, um Freunde hinzuzufügen.</p>
        <Link to="/auth" className="btn btn-primary">Anmelden oder registrieren</Link>
      </div>
    );
  }
  return <FriendsContent key={user.id} userId={user.id} />;
}

function FriendsPreview({ signedIn }: { signedIn: boolean }) {
  const [tab, setTab] = useState<Tab>('friends');
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <header>
        <p className="eyebrow">Gemeinsam spielen</p>
        <h1 className="h-title mt-2">Freunde</h1>
        <p className="mt-2 text-sm text-slate-400">Finde andere Spieler und verwalte deine Freundschaften.</p>
      </header>
      <div role="status" className="card space-y-3 border-amber-300/15 p-4 text-sm text-slate-300">
        <p>Die Freunde-Funktion ist noch nicht verfügbar. Suche, Anfragen und Blockierungen sind derzeit deaktiviert.</p>
        {!signedIn && <p>Für Freunde brauchst du ein reguläres Konto. <Link to="/auth" className="text-sky-200 underline">Anmelden oder registrieren</Link></p>}
      </div>
      <div className="flex flex-wrap gap-1 rounded-xl border border-white/[0.07] bg-ink-900/70 p-1" role="tablist" aria-label="Freundesbereich">
        {([{ id: 'friends', label: 'Freunde' }, { id: 'requests', label: 'Anfragen' }, { id: 'search', label: 'Nutzer suchen' }] as const).map((item) => (
          <button key={item.id} type="button" role="tab" aria-selected={tab === item.id} onClick={() => setTab(item.id)} className={`min-h-10 rounded-lg px-4 text-sm ${tab === item.id ? 'bg-white/[0.09] text-white' : 'text-slate-400'}`}>{item.label}</button>
        ))}
      </div>
      {tab === 'friends' && <p className="card p-4 text-sm text-slate-400">Deine Freundesliste ist bald verfügbar.</p>}
      {tab === 'requests' && <p className="card p-4 text-sm text-slate-400">Freundschaftsanfragen sind bald verfügbar.</p>}
      {tab === 'search' && (
        <div className="flex flex-wrap gap-2">
          <label htmlFor="friend-search-preview" className="sr-only">Exakter Nutzername</label>
          <input id="friend-search-preview" className="input min-w-0 flex-1" placeholder="Exakter Nutzername" disabled />
          <button type="button" className="btn btn-primary opacity-50" disabled><Search size={16} /> Suchen</button>
        </div>
      )}
    </div>
  );
}

function FriendsContent({ userId }: { userId: string }) {
  const [tab, setTab] = useState<Tab>('friends');
  const [profiles, setProfiles] = useState<FriendProfile[]>([]);
  const [searchResults, setSearchResults] = useState<FriendProfile[] | null>(null);
  const [username, setUsername] = useState('');
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const operation = useRef(false);
  const lifetime = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    setLoading(true);
    setError(null);
    void listFriends(userId, controller.signal).then((result) => {
      if (!controller.signal.aborted) {
        setProfiles(result);
        setLoaded(true);
      }
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setError(authErrorMessage(failure));
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => {
      controller.abort();
      lifetime.current = null;
    };
  }, [userId, retry]);

  async function run(task: (signal: AbortSignal) => Promise<void>) {
    const controller = lifetime.current;
    if (!controller || operation.current) return;
    operation.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await task(controller.signal);
    } catch (failure) {
      if (!controller.signal.aborted) setError(authErrorMessage(failure));
    } finally {
      operation.current = false;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function search(event: FormEvent) {
    event.preventDefault();
    if (!loaded || loading) return;
    void run(async (signal) => {
      setSearchResults(null);
      const results = await searchFriends(userId, username, signal);
      if (!signal.aborted) setSearchResults(results);
    });
  }

  function actOn(profile: FriendProfile, action: FriendAction) {
    void run(async (signal) => {
      await changeFriend(userId, profile.user_id, action, signal);
      if (signal.aborted) return;
      setSearchResults(null);
      setNotice('Die Änderung wurde gespeichert.');
      const result = await listFriends(userId, signal);
      if (!signal.aborted) {
        setProfiles(result);
        setLoaded(true);
      }
    });
  }

  function renderRows(rows: FriendProfile[], empty: string) {
    if (!rows.length) return <p className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-4 text-sm text-slate-400">{empty}</p>;
    return (
      <ul className="space-y-2">
        {rows.map((profile) => (
          <li key={profile.user_id} className="card flex flex-wrap items-center gap-3 p-4">
            <Avatar username={profile.username} avatarKey={profile.avatar_key} avatarPath={profile.avatar_path} />
            {profile.relationship === 'friends'
              ? <Link to={`/players/${profile.user_id}`} className="min-w-0 flex-1 truncate font-semibold text-white hover:text-sky-200">{profile.username}</Link>
              : <span className="min-w-0 flex-1 truncate font-semibold text-white">{profile.username}</span>}
            <div className="flex flex-wrap gap-2">
              {profile.relationship === 'friends' && (
                <Link to={`/duels?friend=${profile.user_id}`} className="btn btn-secondary text-sm">Herausfordern</Link>
              )}
              {ACTIONS[profile.relationship].map(({ action, label }) => (
                <button key={action} type="button" className="btn btn-secondary text-sm disabled:opacity-50" disabled={busy || loading} onClick={() => actOn(profile, action)}>{label}</button>
              ))}
            </div>
          </li>
        ))}
      </ul>
    );
  }

  const friends = profiles.filter((profile) => profile.relationship === 'friends');
  const incoming = profiles.filter((profile) => profile.relationship === 'incoming');
  const outgoing = profiles.filter((profile) => profile.relationship === 'outgoing');
  const blocked = profiles.filter((profile) => profile.relationship === 'blocked');

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <header>
        <p className="eyebrow">Gemeinsam spielen</p>
        <h1 className="h-title mt-2">Freunde</h1>
        <p className="mt-2 text-sm text-slate-400">Finde andere Spieler und verwalte deine Freundschaften.</p>
        <Link to="/duels" className="btn btn-secondary mt-4">Freundesduelle</Link>
      </header>
      <div className="flex flex-wrap gap-1 rounded-xl border border-white/[0.07] bg-ink-900/70 p-1" role="tablist" aria-label="Freundesbereich">
        {([{ id: 'friends', label: 'Freunde' }, { id: 'requests', label: 'Anfragen' }, { id: 'search', label: 'Nutzer suchen' }] as const).map((item) => (
          <button key={item.id} type="button" role="tab" aria-selected={tab === item.id} onClick={() => setTab(item.id)} className={`min-h-10 rounded-lg px-4 text-sm ${tab === item.id ? 'bg-white/[0.09] text-white' : 'text-slate-400'}`}>{item.label}</button>
        ))}
      </div>
      {error && <p role="alert" className="rounded-xl border border-rose-300/15 p-3 text-sm text-rose-200">{error}</p>}
      {notice && <p role="status" className="text-sm text-emerald-200">{notice}</p>}
      {(loading || busy) && <p role="status" className="text-sm text-slate-400">{loading ? 'Freunde werden geladen …' : 'Wird verarbeitet …'}</p>}
      {!loading && error && <button type="button" className="btn btn-secondary disabled:opacity-50" disabled={busy} onClick={() => setRetry((value) => value + 1)}>Erneut laden</button>}
      {loaded && tab === 'friends' && (
        <div className="space-y-5">
          <section><h2 className="mb-3 flex items-center gap-2 font-semibold text-white"><Users size={18} /> Freunde</h2>{renderRows(friends, 'Du hast noch keine Freunde hinzugefügt.')}</section>
          {blocked.length > 0 && <section><h2 className="mb-3 font-semibold text-white">Blockierte Nutzer</h2>{renderRows(blocked, '')}</section>}
        </div>
      )}
      {loaded && tab === 'requests' && (
        <div className="space-y-5">
          <section><h2 className="mb-3 font-semibold text-white">Eingehend</h2>{renderRows(incoming, 'Keine eingehenden Anfragen.')}</section>
          <section><h2 className="mb-3 font-semibold text-white">Ausgehend</h2>{renderRows(outgoing, 'Keine ausgehenden Anfragen.')}</section>
        </div>
      )}
      {tab === 'search' && (
        <section className="space-y-4">
          <form onSubmit={search} className="flex flex-wrap gap-2">
            <label htmlFor="friend-search" className="sr-only">Exakter Nutzername</label>
            <input id="friend-search" className="input min-w-0 flex-1" value={username} maxLength={20} onChange={(event) => setUsername(event.target.value)} placeholder="Exakter Nutzername" />
            <button type="submit" className="btn btn-primary disabled:opacity-50" disabled={busy || loading || !loaded}><Search size={16} /> Suchen</button>
          </form>
          {searchResults && renderRows(searchResults, 'Kein verfügbares Profil gefunden.')}
        </section>
      )}
    </div>
  );
}
