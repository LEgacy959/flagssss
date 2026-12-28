import { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Crown, Globe2, Swords, User } from 'lucide-react';
import { GeoGate } from '../components/geo/GeoGate';

/** Entry of Geo Challenge: choose between solo and duel. */
export default function GeoMenu() {
  return (
    <GeoGate>
      {({ access }) => (
        <div className="mx-auto max-w-4xl space-y-6">
          <header className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="eyebrow">Privater Spielmodus</p>
              <h1 className="h-title mt-2 flex items-center gap-3"><Globe2 className="text-sky-200" /> Geo Challenge</h1>
              <p className="mt-2 max-w-2xl text-sm text-slate-400">
                Erkunde einen unbekannten Ort und finde ihn auf der Weltkarte. Solo und Duell haben getrennte Statistiken und
                beeinflussen weder XP, Level noch Ranglisten.
              </p>
            </div>
            {access.role === 'owner' && <Link to="/geo/admin" className="btn btn-ghost"><Crown size={16} /> Verwaltung</Link>}
          </header>
          <nav aria-label="Spielart wählen" className="grid gap-4 sm:grid-cols-2">
            <ModeCard to="/geo/solo" icon={<User size={26} />} tone="border-emerald-300/20 text-emerald-200" title="Solo spielen" text="Allein, in deinem Tempo: Jage deinen Highscore und verbessere dich Runde für Runde." />
            <ModeCard to="/geo/duel" icon={<Swords size={26} />} tone="border-sky-300/20 text-sky-200" title="Duell spielen" text="Zu zweit am selben Ort: Wer näher tippt, holt mehr Punkte. Hier verwaltest du auch Einladungen." />
          </nav>
        </div>
      )}
    </GeoGate>
  );
}

function ModeCard({ to, icon, tone, title, text }: { to: string; icon: ReactNode; tone: string; title: string; text: string }) {
  return (
    <Link to={to} className={`card group flex flex-col gap-4 p-6 transition hover:bg-white/[0.05] focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-300 ${tone}`}>
      <span className="grid h-14 w-14 place-items-center rounded-2xl border border-white/[0.07] bg-white/[0.035]" aria-hidden="true">{icon}</span>
      <span className="flex items-center justify-between gap-3 font-display text-2xl font-semibold text-white">{title} <ArrowRight size={20} className="shrink-0 opacity-60 transition group-hover:translate-x-1" aria-hidden="true" /></span>
      <span className="text-sm text-slate-400">{text}</span>
    </Link>
  );
}
