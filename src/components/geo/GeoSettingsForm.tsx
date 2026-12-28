import { useId } from 'react';
import {
  GEO_CONTINENTS, GEO_MODES, GRACE_SECONDS, GUESS_SECONDS, MAX_ROUNDS, MIN_ROUNDS, ROUND_PRESETS,
  graceLabel, secondsLabel, toggleContinent, validateGeoSettings, validateSoloSettings,
} from '../../lib/geo/config';
import type { GeoSettings } from '../../lib/geo/config';

const chip = (active: boolean) =>
  `min-h-10 rounded-lg border px-3 text-sm transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-300 disabled:opacity-50 ${
    active ? 'border-sky-300/40 bg-sky-300/[0.12] text-white' : 'border-white/[0.08] bg-white/[0.03] text-slate-300 hover:bg-white/[0.06]'
  }`;

/**
 * Game rules. The server validates the same constraints; this form only prevents obviously invalid requests.
 * solo: without the grace period (there is no second player) and with the round presets only.
 */
export function GeoSettingsForm({ value, onChange, disabled = false, solo = false }: { value: GeoSettings; onChange: (next: GeoSettings) => void; disabled?: boolean; solo?: boolean }) {
  const id = useId();
  const error = solo ? validateSoloSettings(value) : validateGeoSettings(value);
  const set = (patch: Partial<GeoSettings>) => onChange({ ...value, ...patch });
  const allSelected = value.continents.length === GEO_CONTINENTS.length;

  return (
    <div className="space-y-5">
      <fieldset className="space-y-2" disabled={disabled}>
        <legend className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-400">Spielmodus</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {GEO_MODES.map((mode) => (
            <button
              key={mode.id}
              type="button"
              aria-pressed={value.mode === mode.id}
              className={`${chip(value.mode === mode.id)} flex flex-col items-start gap-0.5 py-2 text-left`}
              onClick={() => set({ mode: mode.id })}
            >
              <span className="font-display font-semibold">{mode.label}</span>
              <span className="text-xs text-slate-400">{mode.description}</span>
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset className="space-y-2" disabled={disabled}>
        <legend className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-400">Runden</legend>
        <div className="flex flex-wrap items-center gap-2">
          {ROUND_PRESETS.map((rounds) => (
            <button key={rounds} type="button" aria-pressed={value.rounds === rounds} className={chip(value.rounds === rounds)} onClick={() => set({ rounds })}>
              {rounds}
            </button>
          ))}
          {!solo && (
            <>
              <label htmlFor={`${id}-rounds`} className="ml-1 text-sm text-slate-400">Eigene Zahl</label>
              <input
                id={`${id}-rounds`}
                type="number"
                inputMode="numeric"
                min={MIN_ROUNDS}
                max={MAX_ROUNDS}
                className="input w-20"
                value={value.rounds}
                onChange={(event) => set({ rounds: Math.trunc(Number(event.target.value)) })}
              />
              <span className="text-xs text-slate-500">({MIN_ROUNDS}–{MAX_ROUNDS})</span>
            </>
          )}
        </div>
      </fieldset>

      <fieldset className="space-y-2" disabled={disabled}>
        <legend className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-400">Kontinente</legend>
        <div className="flex flex-wrap gap-2">
          {GEO_CONTINENTS.map((continent) => {
            const active = value.continents.includes(continent.id);
            return (
              <button key={continent.id} type="button" aria-pressed={active} className={chip(active)} onClick={() => set({ continents: toggleContinent(value.continents, continent.id) })}>
                {continent.label}
              </button>
            );
          })}
        </div>
        <div className="flex gap-3 text-sm">
          <button type="button" className="text-sky-200 underline-offset-2 hover:underline disabled:opacity-50" disabled={allSelected} onClick={() => set({ continents: GEO_CONTINENTS.map((c) => c.id) })}>Alle auswählen</button>
          <button type="button" className="text-sky-200 underline-offset-2 hover:underline disabled:opacity-50" disabled={value.continents.length === 0} onClick={() => set({ continents: [] })}>Alle abwählen</button>
        </div>
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <label htmlFor={`${id}-guess`} className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-400">Ratezeit pro Runde</label>
          <select
            id={`${id}-guess`}
            className="input w-full"
            disabled={disabled}
            value={value.guessSeconds ?? 'none'}
            onChange={(event) => set({ guessSeconds: event.target.value === 'none' ? null : Number(event.target.value) })}
          >
            {GUESS_SECONDS.map((seconds) => <option key={seconds ?? 'none'} value={seconds ?? 'none'}>{secondsLabel(seconds)}</option>)}
          </select>
        </div>
        {!solo && (
          <div className="space-y-2">
            <label htmlFor={`${id}-grace`} className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-400">Zeit nach dem ersten Tipp</label>
            <select
              id={`${id}-grace`}
              className="input w-full"
              disabled={disabled}
              value={value.graceSeconds ?? 'none'}
              onChange={(event) => set({ graceSeconds: event.target.value === 'none' ? null : Number(event.target.value) })}
            >
              {GRACE_SECONDS.map((seconds) => <option key={seconds ?? 'none'} value={seconds ?? 'none'}>{graceLabel(seconds)}</option>)}
            </select>
            <p className="text-xs text-slate-500">Sobald ein Spieler tippt, bleibt dem anderen höchstens diese Zeit. Die reguläre Zeit wird dadurch nie verlängert.</p>
          </div>
        )}
      </div>

      {error && <p role="alert" className="text-sm text-amber-200">{error}</p>}
    </div>
  );
}
