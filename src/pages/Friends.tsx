import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Search } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { features } from '../lib/features';

type Tab = 'friends' | 'requests' | 'search';

export default function Friends() {
  const { user, loading } = useAuth();
  const [tab, setTab] = useState<Tab>('friends');
  if (loading) return <p role="status" className="text-sm text-slate-400">Konto wird geladen …</p>;

  const signedIn = Boolean(user && !user.is_anonymous);
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <header>
        <p className="eyebrow">Gemeinsam spielen</p>
        <h1 className="h-title mt-2">Freunde</h1>
        <p className="mt-2 text-sm text-slate-400">Finde andere Spieler und verwalte deine Freundschaften.</p>
      </header>
      <div role="status" className="card space-y-3 border-amber-300/15 p-4 text-sm text-slate-300">
        <p>{features.friendsBackend
          ? 'Das Freunde-Backend ist in dieser Vorschau noch nicht eingerichtet.'
          : 'Die Freunde-Funktion ist noch nicht verfügbar. Suche, Anfragen und Blockierungen sind derzeit deaktiviert.'}</p>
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
