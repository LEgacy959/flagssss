import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { ChevronRight, Cloud, Flame, LogIn, Menu, Play, X } from 'lucide-react';
import { Logo, useGeoNavVisible } from '../../Layout';
import { Progress } from '../../ui';
import { DuelNotificationPopup } from '../../DuelNotifications';
import { pageTitle, ShellLink, shellLink, ShellState, useShellState } from '../shell';

/** Variant 2 "Atlas": sidebar workspace on desktop, app bar plus tab bar and "Mehr" sheet on phones. */
const GROUPS: { title: string; links: string[] }[] = [
  { title: 'Spielen', links: ['/', '/play', '/learn'] },
  { title: 'Fortschritt', links: ['/stats', '/ranking'] },
  { title: 'Gemeinschaft', links: ['/friends', '/duels'] },
];
const TABS = ['/', '/play', '/duels', '/ranking', '/friends'];
const MORE = ['/learn', '/stats', '/settings'];

function initials(name: string) {
  return name.trim().slice(0, 1).toUpperCase() || 'F';
}

function PendingDot({ shell, link }: { shell: ShellState; link: ShellLink }) {
  if (link.to !== '/duels' || !shell.notifications.hasPending) return null;
  return <span className="h-2 w-2 shrink-0 rounded-full bg-red-500" aria-label="Offene Duelleinladung" />;
}

function AccountCard({ shell, compact = false }: { shell: ShellState; compact?: boolean }) {
  return (
    <Link
      to={shell.account.to}
      aria-label={shell.account.aria}
      className="group flex items-center gap-3 rounded-lg border border-white/[0.07] bg-white/[0.025] p-3 transition hover:border-teal-300/30 hover:bg-teal-300/[0.04]"
    >
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-teal-200/20 bg-teal-300/10 font-display text-sm font-bold text-teal-100">
        {initials(shell.name)}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold text-white">{shell.name}</span>
        <span className="block truncate text-xs" style={shell.progress ? { color: shell.progress.rankColor } : undefined}>
          <span className={shell.progress ? '' : 'text-slate-400'}>{shell.xpLabel}</span>
        </span>
        {!compact && shell.progress && <Progress value={shell.progress.pct} className="mt-2 h-1.5" color="from-teal-300 to-emerald-200" />}
      </span>
      <span className="flex shrink-0 items-center gap-1 text-xs text-slate-500 group-hover:text-teal-100">
        {shell.signedIn ? <Cloud size={15} /> : <LogIn size={15} />}
        <span className="sr-only">{shell.account.label}</span>
      </span>
    </Link>
  );
}

function SideLink({ link, shell }: { link: ShellLink; shell: ShellState }) {
  return (
    <NavLink
      to={link.to}
      end={link.end}
      className={({ isActive }) =>
        `group flex items-center gap-3 rounded-lg border-l-2 px-3 py-2 text-sm transition ${
          isActive ? 'border-teal-300 bg-teal-300/[0.08] font-semibold text-white' : 'border-transparent text-slate-400 hover:bg-white/[0.04] hover:text-slate-100'
        }`
      }
    >
      <link.icon size={17} className="shrink-0" />
      <span className="flex-1">{link.to === '/' ? 'Übersicht' : link.label}</span>
      <PendingDot shell={shell} link={link} />
    </NavLink>
  );
}

function MoreSheet({ shell, onClose }: { shell: ShellState; onClose: () => void }) {
  const more = useGeoNavVisible() ? ['/geo', ...MORE] : MORE;
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-labelledby="atlas-more-title">
      <button type="button" className="absolute inset-0 bg-black/60" aria-label="Menü schließen" tabIndex={-1} onClick={onClose} />
      <div className="absolute inset-x-0 bottom-0 rounded-t-2xl border-t border-white/10 bg-ink-900 p-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 id="atlas-more-title" className="font-display text-lg font-semibold text-white">Mehr</h2>
          <button ref={closeRef} type="button" className="grid h-10 w-10 place-items-center rounded-lg text-slate-400 hover:bg-white/5 hover:text-white" aria-label="Menü schließen" onClick={onClose}>
            <X size={20} />
          </button>
        </div>
        <AccountCard shell={shell} />
        <nav aria-label="Weitere Bereiche" className="mt-3 grid gap-1">
          {more.map((to) => {
            const link = shellLink(to);
            return (
              <NavLink
                key={to}
                to={to}
                className={({ isActive }) => `flex min-h-12 items-center gap-3 rounded-lg px-3 text-sm ${isActive ? 'bg-teal-300/[0.08] font-semibold text-white' : 'text-slate-300 hover:bg-white/5'}`}
              >
                <link.icon size={18} /> <span className="flex-1">{link.label}</span> <ChevronRight size={16} className="text-slate-600" />
              </NavLink>
            );
          })}
        </nav>
      </div>
    </div>
  );
}

export default function AtlasLayout() {
  const shell = useShellState();
  const { pathname } = useLocation();
  const [moreOpen, setMoreOpen] = useState(false);
  const closeMore = useCallback(() => setMoreOpen(false), []);
  const inGame = pathname === '/game';
  const title = pageTitle(pathname);
  const geoVisible = useGeoNavVisible();
  const groups = geoVisible ? GROUPS.map((group) => (group.title === 'Gemeinschaft' ? { ...group, links: [...group.links, '/geo'] } : group)) : GROUPS;
  const moreActive = [...MORE, ...(geoVisible ? ['/geo'] : [])].some((to) => pathname.startsWith(to)) || pathname.startsWith('/profile') || pathname.startsWith('/auth');

  useEffect(() => setMoreOpen(false), [pathname]);

  return (
    <div className={`min-h-screen ${inGame ? '' : 'lg:grid lg:grid-cols-[17rem_minmax(0,1fr)]'}`}>
      {!inGame && (
        <aside className="sticky top-0 hidden h-screen flex-col gap-6 overflow-y-auto border-r border-white/[0.06] bg-ink-950/80 px-4 py-5 lg:flex">
          <Logo />
          <AccountCard shell={shell} />
          <nav aria-label="Hauptnavigation" className="flex-1 space-y-5">
            {groups.map((group) => (
              <div key={group.title}>
                <div className="mb-1.5 px-3 text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-500">{group.title}</div>
                <div className="space-y-0.5">
                  {group.links.map((to) => <SideLink key={to} link={shellLink(to)} shell={shell} />)}
                </div>
              </div>
            ))}
          </nav>
          <div className="space-y-3 border-t border-white/[0.06] pt-4">
            <SideLink link={shellLink('/settings')} shell={shell} />
            <p className="px-3 text-[11px] leading-relaxed text-slate-600">Flagmania · Know the world. Guess the flag. · Flaggen von flagcdn.com</p>
          </div>
        </aside>
      )}

      <div className="flex min-h-screen min-w-0 flex-col">
        <header className="sticky top-0 z-40 border-b border-white/[0.06] bg-ink-950/90 backdrop-blur">
          <div className={`mx-auto flex items-center gap-3 px-4 py-3 sm:px-8 ${inGame ? 'max-w-4xl' : 'max-w-6xl'}`}>
            <div className={inGame ? '' : 'lg:hidden'}>
              <Logo />
            </div>
            <div className="hidden min-w-0 flex-1 sm:block">
              <div className="text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-500">Flagmania</div>
              <div className="truncate font-display text-base font-semibold text-white" aria-hidden="true">{title}</div>
            </div>
            <div className="ml-auto flex items-center gap-2">
              {!inGame && (
                <span className="chip hidden md:inline-flex" title="Tage in Folge gespielt">
                  <Flame size={13} className="text-amber-300" /> {shell.dayStreak} Tage
                </span>
              )}
              {!inGame && pathname !== '/play' && (
                <Link to="/play" className="btn-primary hidden min-h-10 !py-2 text-sm sm:inline-flex">
                  <Play size={15} fill="currentColor" /> Neue Runde
                </Link>
              )}
              <Link to={shell.account.to} aria-label={shell.account.aria} className="glass flex min-h-10 items-center gap-2 rounded-lg px-3 text-sm text-slate-300 hover:text-white lg:hidden">
                {shell.signedIn ? <Cloud size={16} className="text-teal-200" /> : <LogIn size={16} />}
                <span className="hidden sm:inline">{shell.account.label}</span>
              </Link>
            </div>
          </div>
        </header>

        <main className={`mx-auto w-full flex-1 px-4 pt-6 sm:px-8 lg:pt-8 ${inGame ? 'max-w-4xl pb-10' : 'max-w-6xl pb-28 lg:pb-12'}`}>
          <Outlet />
        </main>
      </div>

      <DuelNotificationPopup notifications={shell.notifications} />

      {!inGame && (
        <nav aria-label="Mobile Navigation" className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-6 border-t border-white/[0.07] bg-ink-950/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden">
          {TABS.map((to) => {
            const link = shellLink(to);
            const pending = to === '/duels' && shell.notifications.hasPending;
            return (
              <NavLink
                key={to}
                to={to}
                end={link.end}
                aria-label={pending ? 'Duelle – offene Duelleinladung' : link.label}
                className={({ isActive }) =>
                  `relative flex min-h-14 flex-col items-center justify-center gap-1 text-[11px] transition ${isActive ? 'text-teal-200' : 'text-slate-500 hover:text-slate-300'}`
                }
              >
                {({ isActive }) => (
                  <>
                    {isActive && <span aria-hidden="true" className="absolute inset-x-5 top-0 h-0.5 rounded-full bg-teal-300" />}
                    <span className="relative">
                      <link.icon size={20} />
                      {pending && <span aria-hidden="true" className="absolute -right-1 -top-1 h-2 w-2 rounded-full bg-red-500" />}
                    </span>
                    {link.short}
                  </>
                )}
              </NavLink>
            );
          })}
          <button
            type="button"
            aria-haspopup="dialog"
            aria-expanded={moreOpen}
            onClick={() => setMoreOpen(true)}
            className={`relative flex min-h-14 flex-col items-center justify-center gap-1 text-[11px] transition ${moreActive ? 'text-teal-200' : 'text-slate-500 hover:text-slate-300'}`}
          >
            {moreActive && <span aria-hidden="true" className="absolute inset-x-5 top-0 h-0.5 rounded-full bg-teal-300" />}
            <Menu size={20} /> Mehr
          </button>
        </nav>
      )}
      {moreOpen && !inGame && <MoreSheet shell={shell} onClose={closeMore} />}
    </div>
  );
}
