import { Globe, Map, Infinity as InfinityIcon, Timer, Heart, ListChecks, Skull, CalendarDays, LucideProps } from 'lucide-react';
import { ComponentType } from 'react';

const icons: Record<string, ComponentType<LucideProps>> = { Globe, Map, Infinity: InfinityIcon, Timer, Heart, ListChecks, Skull, CalendarDays };

export function ModeIcon({ name, ...p }: { name: string } & LucideProps) {
  const I = icons[name] ?? Globe;
  return <I {...p} />;
}
