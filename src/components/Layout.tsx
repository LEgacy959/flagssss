import { NavLink, Outlet, Link } from 'react-router-dom';
import { BarChart3, BookOpen, Cloud, Home, LogIn, Play, Settings, Swords, Trophy, Users } from 'lucide-react';
import { useStore } from '../store/StoreContext';
import { levelInfo, rankFor } from '../lib/progress';
import { Progress } from './ui';
import { BrandMark } from './BrandMark';
import { useAuth } from '../context/AuthContext';
import { DuelNotificationPopup, useDuelNotifications } from './DuelNotifications';
import { useAccountXp } from '../context/AccountXpContext';
import { accountXpLabel } from '../lib/accountXp';
import { features } from '../lib/features';

const links = [
  { to: '/', label: 'Start', icon: Home, end: true },
  { to: '/play', label: 'Spielen', icon: Play },
  { to: '/learn', label: 'Lernen', icon: BookOpen },
  { to: '/stats', label: 'Statistik', icon: BarChart3 },
  { to: '/ranking', label: 'Bestenliste', icon: Trophy },
  { to: '/friends', label: 'Freunde', icon: Users },
  { to: '/duels', label: 'Duelle', icon: Swords },
  { to: '/settings', label: 'Einstellungen', icon: Settings },
];

export function Logo() {
  return (
    <Link to="/" className="group flex shrink-0 items-center gap-2.5" aria-label="Flagmania Startseite">
      <BrandMark className="h-9 w-9 shadow-lg shadow-indigo-950/30 transition-transform duration-200 group-hover:-rotate-6" />
      <span className="font-display text-lg font-bold tracking-tight text-white sm:text-xl">
        Flag<span className="bg-gradient-to-r from-neon-violet to-neon-cyan bg-clip-text text-transparent">mania</span>
      </span>
    </Link>
  );
}

export function Layout() {
  const { store, settings } = useStore();
  const { user, session, enabled } = useAuth();
  const notifications = useDuelNotifications(user && !user.is_anonymous ? user.id : null, session?.access_token ?? null);
  const lv = levelInfo(store.profile.xp);
  const rank = rankFor(lv.level);
  const accountXp = useAccountXp();

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-40 border-b border-white/[0.07] bg-ink-950/90 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <Logo />
          <nav aria-label="Hauptnavigation" className="hidden items-center gap-1 xl:flex">
            {links.map((l) => (
              <NavLink
                key={l.to}
                to={l.to}
                end={l.end}
                className={({ isActive }) =>
                  `flex items-center gap-1.5 rounded-lg border px-2 py-2 text-sm font-medium transition 2xl:gap-2 2xl:px-3 ${
                    isActive ? 'border-white/[0.08] bg-white/[0.07] text-white' : 'border-transparent text-slate-400 hover:bg-white/[0.04] hover:text-slate-100'
                  }`
                }
              >
                <l.icon size={16} /> {l.label}
                {l.to === '/duels' && notifications.hasPending && <span className="h-2 w-2 rounded-full bg-red-500" aria-label="Offene Duelleinladung" />}
              </NavLink>
            ))}
          </nav>
          <div className="flex items-center gap-2">
            <Link to="/stats" className="glass flex min-w-0 items-center gap-3 rounded-xl px-3 py-2 transition hover:border-white/15 hover:bg-white/[0.06]" title="Profil & Fortschritt">
              <div className="text-right leading-tight">
                <div className="max-w-28 truncate text-xs font-semibold text-white">{store.profile.name}</div>
                {features.accountXp ? (
                  <div className="text-[11px] text-slate-400">{accountXpLabel(accountXp, !!user && !user.is_anonymous)}</div>
                ) : (
                  <div className="text-[11px]" style={{ color: rank.color }}>
                    Lv. {lv.level} · {rank.name}
                  </div>
                )}
              </div>
              <Progress value={lv.pct} className="hidden w-16 xl:block" />
            </Link>
            <Link
              to={user ? '/profile' : '/auth'}
              aria-label={user ? 'Online-Profil öffnen' : enabled ? 'Anmelden' : 'Konto einrichten'}
              title={user ? 'Online-Profil' : enabled ? 'Anmelden' : 'Online-Konto einrichten'}
              className="glass flex min-h-11 shrink-0 items-center gap-2 rounded-xl px-3 text-sm font-medium text-slate-300 transition hover:border-white/15 hover:text-white"
            >
              {user ? <Cloud size={17} className="text-sky-200" /> : <LogIn size={17} />}
              <span className="hidden sm:inline">{user ? 'Konto' : 'Anmelden'}</span>
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 pb-28 pt-6 sm:px-6 xl:pb-12 lg:pt-8">
        <Outlet />
      </main>
      <DuelNotificationPopup notifications={notifications} />

      <footer className="hidden border-t border-white/5 py-6 text-center text-xs text-slate-500 xl:block">
        Flagmania · Know the world. Guess the flag. · Flaggen von flagcdn.com
      </footer>

      <nav aria-label="Mobile Navigation" className="glass fixed inset-x-0 bottom-0 z-40 grid grid-cols-8 border-x-0 border-b-0 pb-[env(safe-area-inset-bottom)] xl:hidden">
        {links.map((l) => (
          <NavLink
            key={l.to}
            to={l.to}
            end={l.end}
            aria-label={l.to === '/duels' && notifications.hasPending ? 'Duelle – offene Duelleinladung' : l.label}
            className={({ isActive }) =>
              `flex min-w-0 min-h-14 flex-col items-center justify-center gap-1 py-2 text-[10px] transition ${
                isActive ? 'bg-white/[0.055] text-sky-200' : 'text-slate-500 hover:text-slate-300'
              }`
            }
          >
            <span className="relative">
              <l.icon size={20} />
              {l.to === '/duels' && notifications.hasPending && <span aria-hidden="true" className="absolute -right-1 -top-1 h-2 w-2 rounded-full bg-red-500" />}
            </span>
            <span className="max-w-full truncate">{l.label === 'Bestenliste' ? 'Liste' : l.label === 'Einstellungen' ? 'Mehr' : l.label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
