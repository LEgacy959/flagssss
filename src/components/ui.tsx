import { motion } from 'framer-motion';
import { ReactNode } from 'react';

export function Progress({ value, className = '', color = 'from-neon-violet to-neon-cyan' }: { value: number; className?: string; color?: string }) {
  return (
    <div
      className={`h-2.5 overflow-hidden rounded-full bg-white/10 ${className}`}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(Math.max(0, Math.min(1, value)) * 100)}
    >
      <motion.div
        className={`h-full rounded-full bg-gradient-to-r ${color}`}
        initial={false}
        animate={{ width: `${Math.max(0, Math.min(1, value)) * 100}%` }}
        transition={{ type: 'spring', stiffness: 120, damping: 20 }}
      />
    </div>
  );
}

export function StatTile({ icon, label, value, sub }: { icon: ReactNode; label: string; value: ReactNode; sub?: string }) {
  return (
    <div className="card flex items-center gap-4">
      <div className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-neon-violet/30 to-neon-cyan/20 text-neon-cyan">{icon}</div>
      <div className="min-w-0">
        <div className="text-xs uppercase tracking-wider text-slate-400">{label}</div>
        <div className="font-display text-2xl font-bold text-white">{value}</div>
        {sub && <div className="text-xs text-slate-500">{sub}</div>}
      </div>
    </div>
  );
}

export function Empty({ icon, title, text, action }: { icon: ReactNode; title: string; text: string; action?: ReactNode }) {
  return (
    <div className="card flex flex-col items-center gap-3 py-10 text-center">
      <div className="text-slate-500">{icon}</div>
      <div className="font-display text-lg font-semibold text-white">{title}</div>
      <p className="max-w-sm text-sm text-slate-400">{text}</p>
      {action}
    </div>
  );
}
