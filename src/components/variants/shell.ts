import { BarChart3, BookOpen, Globe2, Home, LucideIcon, Play, Settings, Swords, Trophy, Users } from 'lucide-react';
import { useStore } from '../../store/StoreContext';
import { useAuth } from '../../context/AuthContext';
import { useAccountXp, useProgressProfile } from '../../context/AccountXpContext';
import { useDuelNotifications } from '../DuelNotifications';
import { accountProgress, accountXpLabel } from '../../lib/accountXp';

export interface ShellLink {
  to: string;
  label: string;
  short: string;
  icon: LucideIcon;
  end?: boolean;
}

/** Same destinations as the variant 1 navigation; variants only arrange them differently. */
export const SHELL_LINKS: ShellLink[] = [
  { to: '/', label: 'Start', short: 'Start', icon: Home, end: true },
  { to: '/play', label: 'Spielen', short: 'Spielen', icon: Play },
  { to: '/learn', label: 'Lernen', short: 'Lernen', icon: BookOpen },
  { to: '/stats', label: 'Statistik', short: 'Statistik', icon: BarChart3 },
  { to: '/ranking', label: 'Bestenliste', short: 'Liste', icon: Trophy },
  { to: '/friends', label: 'Freunde', short: 'Freunde', icon: Users },
  { to: '/duels', label: 'Duelle', short: 'Duelle', icon: Swords },
  // Members only: shells add it when useGeoNavVisible() is true.
  { to: '/geo', label: 'Geo Challenge', short: 'Geo', icon: Globe2 },
  { to: '/settings', label: 'Einstellungen', short: 'Mehr', icon: Settings },
];

export const shellLink = (to: string) => SHELL_LINKS.find((link) => link.to === to)!;

const PAGE_TITLES: [prefix: string, title: string][] = [
  ['/players/', 'Spielerprofil'],
  ['/duels', 'Duelle'],
  ['/geo', 'Geo Challenge'],
  ['/play', 'Spielen'],
  ['/game', 'Aktuelle Runde'],
  ['/learn', 'Lernen'],
  ['/stats', 'Statistik'],
  ['/ranking', 'Bestenliste'],
  ['/friends', 'Freunde'],
  ['/auth', 'Anmelden'],
  ['/profile', 'Online-Profil'],
  ['/settings', 'Einstellungen'],
];

export function pageTitle(pathname: string): string {
  if (pathname === '/' || pathname === '') return 'Übersicht';
  return PAGE_TITLES.find(([prefix]) => pathname.startsWith(prefix))?.[1] ?? 'Flagmania';
}

/**
 * Account and XP summary shown by shells and start pages. Mirrors the data the variant 1 header uses:
 * with account XP enabled only the server-side account total is shown, never local XP.
 */
export function useAccountSummary() {
  const { store } = useStore();
  const { user, enabled } = useAuth();
  const regularAccount = !!user && !user.is_anonymous;
  const accountXp = useAccountXp();

  const { profile } = useProgressProfile();
  const account = regularAccount && accountXp.status === 'ready' && accountXp.totalXp !== null ? accountProgress(accountXp.totalXp) : null;

  const progress = account && { level: account.level, rankName: account.rank.name, rankColor: account.rank.color, pct: account.pct };
  const xpLabel = accountXpLabel(accountXp, regularAccount);

  return {
    name: store.profile.name,
    dayStreak: profile.dayStreak,
    signedIn: !!user,
    regularAccount,
    progress,
    xpLabel,
    account: {
      to: user ? '/profile' : '/auth',
      label: user ? 'Konto' : 'Anmelden',
      aria: user ? 'Online-Profil öffnen' : enabled ? 'Anmelden' : 'Konto einrichten',
    },
  };
}

/** Shell state including duel notifications. Call it once per layout: it polls for invitations. */
export function useShellState() {
  const summary = useAccountSummary();
  const { user, session } = useAuth();
  const notifications = useDuelNotifications(summary.regularAccount && user ? user.id : null, session?.access_token ?? null);
  return { ...summary, notifications };
}

export type ShellState = ReturnType<typeof useShellState>;
