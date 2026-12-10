import { NavLink, Outlet, Link } from 'react-router-dom';
import { BarChart3, BookOpen, Flag, Home, Play, Settings, Trophy } from 'lucide-react';
import { useStore } from '../store/StoreContext';
import { levelInfo, rankFor } from '../lib/progress';
import { Progress } from './ui';

const links = [
  { to: '/', label: 'Start', icon: Home, end: true },
  { to: '/play', label: 'Spielen', icon: Play },
  { to: '/learn', label: 'Lernen', icon: BookOpen },
  { to: '/stats', label: 'Statistik', icon: BarChart3 },
  { to: '/ranking', label: 'Bestenliste', icon: Trophy },
  { to: '/settings', label: 'Einstellungen', icon: Settings },
];

export function Logo() {
  return (
    <Link to="/" className="flex items-center gap-2.5" aria-label="FLAGORA Startseite">
      <span className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-neon-violet to-neon-cyan shadow-glow">
        <Flag size={18} className="text-white" />
      </span>
      <span className="font-display text-xl font-bold tracking-[0.18em] text-white">FLAGORA</span>
    </Link>
  );
}

export function Layout() {
  const { store } = useStore();
  const lv = levelInfo(store.profile.xp);
  const rank = rankFor(lv.level);

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-40 border-b border-white/5 bg-ink-950/70 backdrop-blur-xl">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3">
          <Logo />
          <nav className="hidden items-center gap-1 md:flex">
            {links.map((l) => (
              <NavLink
                key={l.to}
                to={l.to}
                end={l.end}
                className={({ isActive }) =>
                  `flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition ${
                    isActive ? 'bg-white/10 text-white' : 'text-slate-400 hover:bg-white/5 hover:text-white'
                  }`
                }
              >
                <l.icon size={16} /> {l.label}
              </NavLink>
            ))}
          </nav>
          <Link to="/stats" className="glass flex items-center gap-3 rounded-xl px-3 py-1.5" title="Profil & Fortschritt">
            <div className="text-right leading-tight">
              <div className="text-xs font-semibold text-white">{store.profile.name}</div>
              <div className="text-[11px]" style={{ color: rank.color }}>
                Lv. {lv.level} · {rank.name}
              </div>
            </div>
            <Progress value={lv.pct} className="hidden w-16 sm:block" />
          </Link>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 pb-28 pt-6 md:pb-12">
        <Outlet />
      </main>

      <footer className="hidden border-t border-white/5 py-6 text-center text-xs text-slate-500 md:block">
        FLAGORA · Flaggen von flagcdn.com · Daten lokal in deinem Browser gespeichert
      </footer>

      <nav className="glass fixed inset-x-0 bottom-0 z-40 grid grid-cols-6 border-x-0 border-b-0 pb-[env(safe-area-inset-bottom)] md:hidden">
        {links.map((l) => (
          <NavLink
            key={l.to}
            to={l.to}
            end={l.end}
            aria-label={l.label}
            className={({ isActive }) =>
              `flex flex-col items-center gap-0.5 py-2.5 text-[10px] ${isActive ? 'text-neon-cyan' : 'text-slate-500'}`
            }
          >
            <l.icon size={20} />
            <span className="max-w-full truncate">{l.label === 'Bestenliste' ? 'Liste' : l.label === 'Einstellungen' ? 'Mehr' : l.label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
