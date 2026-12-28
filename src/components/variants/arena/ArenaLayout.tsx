import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { CalendarCheck, CalendarDays, Cloud, Flame, LogIn, Play } from 'lucide-react';
import { Logo, useGeoNavVisible } from '../../Layout';
import { Progress } from '../../ui';
import { DuelNotificationPopup } from '../../DuelNotifications';
import { useStore } from '../../../store/StoreContext';
import { useProgressProfile } from '../../../context/AccountXpContext';
import { utcDayKey } from '../../../lib/storage';
import { GameConfig } from '../../../lib/game';
import { shellLink, ShellState, useShellState } from '../shell';

/** Variant 3 "Arena": game HUD on top, floating dock at the bottom, play button in the centre. */
const DOCK_LEFT = ['/', '/learn', '/stats'];
const DOCK_RIGHT = ['/ranking', '/friends', '/duels', '/settings'];

function DockItem({ to, shell }: { to: string; shell: ShellState }) {
  const link = shellLink(to);
  const pending = to === '/duels' && shell.notifications.hasPending;
  return (
    <NavLink
      to={to}
      end={link.end}
      title={link.label}
      aria-label={pending ? 'Duelle – offene Duelleinladung' : link.label}
      className={({ isActive }) =>
        `relative flex h-12 min-w-9 flex-col items-center justify-center gap-0.5 rounded-2xl px-1.5 text-[10px] font-bold uppercase tracking-wide transition sm:min-w-16 sm:px-2 ${
          isActive ? 'bg-white/[0.12] text-amber-200' : 'text-slate-400 hover:bg-white/[0.06] hover:text-white'
        }`
      }
    >
      <span className="relative">
        <link.icon size={20} />
        {pending && <span aria-hidden="true" className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full border-2 border-ink-900 bg-red-500" />}
      </span>
      <span className="hidden sm:block">{link.short}</span>
    </NavLink>
  );
}

function LevelBadge({ shell }: { shell: ShellState }) {
  const color = shell.progress?.rankColor ?? '#94a3b8';
  return (
    <span
      className="grid h-10 w-10 shrink-0 place-items-center rounded-full border-2 font-display text-sm font-bold text-white"
      style={{ borderColor: color, boxShadow: `0 0 18px -4px ${color}` }}
      aria-hidden="true"
    >
      {shell.progress ? shell.progress.level : '–'}
    </span>
  );
}

export default function ArenaLayout() {
  const shell = useShellState();
  const { settings } = useStore();
  const { pathname } = useLocation();
  const inGame = pathname === '/game';
  const geoVisible = useGeoNavVisible();
  const dockRight = geoVisible ? [...DOCK_RIGHT.slice(0, -1), '/geo', DOCK_RIGHT[DOCK_RIGHT.length - 1]] : DOCK_RIGHT;
  const today = utcDayKey();
  const { profile } = useProgressProfile();
  const dailyDone = profile.history.some((run) => run.mode === 'daily' && run.daily === today);
  const dailyConfig: GameConfig = { mode: 'daily', difficulty: settings.difficulty, includeTerritories: settings.includeTerritories, daily: today };

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-40 border-b-2 border-white/[0.06] bg-ink-950/85 backdrop-blur-xl">
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-2.5 sm:px-6">
          <Logo />
          {inGame ? (
            <span className="chip ml-auto"><Play size={12} fill="currentColor" /> Runde läuft</span>
          ) : (
            <>
              <div className="ml-auto hidden items-center gap-2 md:flex" aria-label="Spielstatus">
                <span className="chip" title="Tage in Folge gespielt"><Flame size={13} className="text-orange-300" /> {shell.dayStreak} Tage</span>
                <Link to="/game" state={{ config: dailyConfig }} className={`chip transition hover:border-amber-300/40 ${dailyDone ? 'text-emerald-300' : 'text-amber-200'}`}>
                  {dailyDone ? <CalendarCheck size={13} /> : <CalendarDays size={13} />} {dailyDone ? 'Daily erledigt' : 'Daily offen'}
                </Link>
              </div>
              <Link
                to={shell.account.to}
                aria-label={`${shell.account.aria} – ${shell.xpLabel}`}
                className="ml-auto flex min-w-0 items-center gap-3 rounded-2xl border-2 border-white/[0.08] bg-white/[0.04] py-1 pl-1 pr-3 transition hover:border-amber-300/30 md:ml-0"
              >
                <LevelBadge shell={shell} />
                <span className="min-w-0 leading-tight">
                  <span className="flex items-center gap-1.5 text-xs font-bold text-white">
                    <span className="max-w-24 truncate sm:max-w-32">{shell.name}</span>
                    {shell.signedIn ? <Cloud size={12} className="shrink-0 text-amber-200" /> : <LogIn size={12} className="shrink-0 text-slate-400" />}
                  </span>
                  <span className="block max-w-32 truncate text-[10px] uppercase tracking-wider text-slate-400 sm:max-w-44">{shell.xpLabel}</span>
                  {shell.progress && <Progress value={shell.progress.pct} className="mt-1 hidden h-1 w-28 sm:block" color="from-amber-300 to-pink-400" />}
                </span>
              </Link>
            </>
          )}
        </div>
      </header>

      <main className={`mx-auto w-full max-w-6xl flex-1 px-4 pt-6 sm:px-6 ${inGame ? 'pb-10' : 'pb-36'}`}>
        <Outlet />
        {!inGame && <footer className="mt-12 text-center text-[11px] uppercase tracking-widest text-slate-600">Flagmania · Know the world. Guess the flag. · Flaggen von flagcdn.com</footer>}
      </main>

      <DuelNotificationPopup notifications={shell.notifications} />

      {!inGame && (
        <nav
          aria-label="Hauptnavigation"
          className="fixed bottom-[calc(env(safe-area-inset-bottom)+0.75rem)] left-1/2 z-40 flex -translate-x-1/2 items-center gap-0.5 rounded-[1.75rem] border-2 border-white/10 bg-ink-900/95 p-1.5 shadow-2xl shadow-black/50 backdrop-blur-xl sm:gap-1"
        >
          {DOCK_LEFT.map((to) => <DockItem key={to} to={to} shell={shell} />)}
          <NavLink
            to="/play"
            title="Spielen"
            aria-label="Spielen"
            className={({ isActive }) =>
              `mx-1 -my-4 grid h-14 w-14 sm:h-16 sm:w-16 shrink-0 place-items-center rounded-full border-4 border-ink-950 bg-gradient-to-b from-amber-300 to-orange-500 text-ink-950 shadow-[0_6px_0_0_rgba(0,0,0,0.45)] transition hover:from-amber-200 hover:to-orange-400 active:translate-y-0.5 ${
                isActive ? 'ring-2 ring-amber-200/70' : ''
              }`
            }
          >
            <Play size={26} fill="currentColor" />
          </NavLink>
          {dockRight.map((to) => <DockItem key={to} to={to} shell={shell} />)}
        </nav>
      )}
    </div>
  );
}
