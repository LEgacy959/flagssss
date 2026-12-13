import { ReactNode, useState } from 'react';
import { AlertTriangle, Globe2, Palette, Save, Trash2, User } from 'lucide-react';
import { DIFFICULTIES } from '../lib/game';
import { UI_VARIANTS } from '../lib/uiVariant';
import { useUiVariant } from '../context/UiVariantContext';
import { useStore } from '../store/StoreContext';

function Toggle({ label, desc, checked, onChange }: { label: string; desc?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div>
        <div className="font-medium text-white">{label}</div>
        {desc && <div className="text-xs text-slate-400">{desc}</div>}
      </div>
      <button
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={() => onChange(!checked)}
        className={`relative h-8 w-12 shrink-0 rounded-full border border-white/[0.08] transition-colors focus-visible:ring-2 focus-visible:ring-indigo-200 focus-visible:ring-offset-2 focus-visible:ring-offset-ink-900 ${checked ? 'bg-indigo-300' : 'bg-white/10'}`}
      >
        <span className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow-sm transition-all ${checked ? 'left-[26px]' : 'left-1'}`} />
      </button>
    </div>
  );
}

function Section({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <section className="card space-y-4">
      <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-white">
        <span className="text-neon-cyan">{icon}</span>
        {title}
      </h2>
      {children}
    </section>
  );
}

export default function SettingsPage() {
  const { store, settings, updateSettings, setName, reset } = useStore();
  const [name, setNameDraft] = useState(store.profile.name);
  const [saved, setSaved] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const ui = useUiVariant();

  const saveName = () => {
    setName(name);
    setNameDraft(name.trim().slice(0, 20) || 'Spieler');
    setSaved(true);
    window.setTimeout(() => setSaved(false), 1500);
  };

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <header>
        <p className="mb-2 text-xs font-semibold uppercase tracking-[0.16em] text-slate-400">Dein Spiel, deine Regeln</p>
        <h1 className="h-title">Einstellungen</h1>
      </header>

      <Section icon={<User size={20} />} title="Spieler">
        <form
          className="flex flex-col gap-2 sm:flex-row"
          onSubmit={(e) => {
            e.preventDefault();
            saveName();
          }}
        >
          <input className="input flex-1" value={name} maxLength={20} onChange={(e) => setNameDraft(e.target.value)} aria-label="Spielername" />
          <button type="submit" className="btn btn-primary shrink-0 sm:w-auto" disabled={!name.trim() || name.trim() === store.profile.name}>
            <Save size={16} /> {saved ? 'Gespeichert' : 'Speichern'}
          </button>
        </form>
      </Section>

      <Section icon={<Save size={20} />} title="Spiel">
        <Toggle label="Sound" checked={settings.sound} onChange={(sound) => updateSettings({ sound })} />
        <Toggle label="Animationen" checked={settings.animations} onChange={(animations) => updateSettings({ animations })} />
        <Toggle
          label="Gebiete einbeziehen"
          desc="Abhängige Gebiete und Territorien als Fragen zulassen."
          checked={settings.includeTerritories}
          onChange={(includeTerritories) => updateSettings({ includeTerritories })}
        />
        <div>
          <div className="mb-2 font-medium text-white">Standard-Schwierigkeit</div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {DIFFICULTIES.map((d) => (
              <button
                key={d.id}
                aria-pressed={settings.difficulty === d.id}
                title={d.desc}
                onClick={() => updateSettings({ difficulty: d.id })}
                className={settings.difficulty === d.id ? 'btn btn-primary' : 'btn btn-ghost'}
              >
                {d.label}
              </button>
            ))}
          </div>
        </div>
      </Section>

      {ui.enabled && (
        <Section icon={<Palette size={20} />} title="Design">
          <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="UI-Variante">
            {UI_VARIANTS.map((variant) => (
              <button
                key={variant.id}
                type="button"
                role="radio"
                aria-checked={ui.variant === variant.id}
                onClick={() => ui.setVariant(variant.id)}
                className={`${ui.variant === variant.id ? 'btn btn-primary' : 'btn btn-ghost'} h-auto flex-col items-start gap-0.5 text-left`}
              >
                <span>{variant.id} · {variant.name}</span>
                <span className="text-xs font-normal normal-case tracking-normal opacity-80">{variant.desc}</span>
              </button>
            ))}
          </div>
          <p className="text-xs text-slate-400">Standard ist Classic. Alle Designs nutzen dieselben Daten und dieselbe Spiellogik; der Wechsel gilt sofort und wird auf diesem Gerät gespeichert.</p>
        </Section>
      )}

      <Section icon={<Globe2 size={20} />} title="Sprache">
        <div className="flex flex-wrap gap-2">
          <button aria-pressed className="btn btn-primary" disabled>
            Deutsch
          </button>
        </div>
        <p className="text-xs text-slate-400">Die App ist derzeit nur auf Deutsch verfügbar. Weitere Sprachen werden erst angeboten, wenn die gesamte Oberfläche übersetzt ist.</p>
      </Section>

      <Section icon={<Trash2 size={20} />} title="Lokale Daten">
        <p className="text-sm text-slate-400">
          Löscht Profil, Fortschritt, Verlauf und Einstellungen auf diesem Gerät. Das kann nicht rückgängig gemacht werden.
        </p>
        {confirming ? (
          <div className="space-y-3 rounded-xl border border-red-500/40 bg-red-500/10 p-4" role="alertdialog" aria-label="Zurücksetzen bestätigen">
            <div className="flex items-center gap-2 font-medium text-red-300">
              <AlertTriangle size={18} /> Wirklich alles zurücksetzen?
            </div>
            <div className="flex gap-2">
              <button
                className="btn bg-red-500 text-white hover:bg-red-600"
                onClick={() => {
                  reset();
                  setNameDraft('Spieler');
                  setConfirming(false);
                }}
              >
                Ja, alles löschen
              </button>
              <button className="btn btn-ghost" onClick={() => setConfirming(false)}>
                Abbrechen
              </button>
            </div>
          </div>
        ) : (
          <button className="btn btn-ghost text-red-300" onClick={() => setConfirming(true)}>
            <Trash2 size={16} /> Lokale Daten zurücksetzen
          </button>
        )}
      </Section>
    </div>
  );
}
