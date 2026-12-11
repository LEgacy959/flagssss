import { ReactNode, useState } from 'react';
import { AlertTriangle, Globe2, LogOut, Save, Trash2, User } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { DIFFICULTIES } from '../lib/game';
import { authErrorMessage } from '../lib/authErrors';
import { useAuth } from '../context/AuthContext';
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
  const { enabled, loading: authLoading, user, signOut } = useAuth();
  const navigate = useNavigate();
  const [name, setNameDraft] = useState(store.profile.name);
  const [saved, setSaved] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [logoutError, setLogoutError] = useState<string | null>(null);

  const saveName = () => {
    setName(name);
    setNameDraft(name.trim().slice(0, 20) || 'Spieler');
    setSaved(true);
    window.setTimeout(() => setSaved(false), 1500);
  };

  async function handleSignOut() {
    if (!user || signingOut) return;
    setSigningOut(true);
    setLogoutError(null);
    try {
      await signOut();
      navigate('/', { replace: true });
    } catch (error) {
      setLogoutError(authErrorMessage(error));
    } finally {
      setSigningOut(false);
    }
  }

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

      <Section icon={<Globe2 size={20} />} title="Sprache">
        <div className="flex flex-wrap gap-2">
          <button aria-pressed className="btn btn-primary" disabled>
            Deutsch
          </button>
        </div>
        <p className="text-xs text-slate-400">Die App ist derzeit nur auf Deutsch verfügbar. Weitere Sprachen werden erst angeboten, wenn die gesamte Oberfläche übersetzt ist.</p>
      </Section>

      {enabled && !authLoading && (user || signingOut || logoutError) && (
        <Section icon={<LogOut size={20} />} title="Konto">
          {user ? (
            <p className="text-sm text-slate-400">
              Angemeldet als <span className="text-slate-200">{user.email}</span>. Deine lokalen Spielstände bleiben beim Abmelden erhalten.
            </p>
          ) : signingOut ? (
            <p className="text-sm text-slate-400">Deine Sitzung wird beendet. Lokale Spielstände bleiben erhalten.</p>
          ) : (
            <p className="text-sm text-slate-400">Der Abmeldevorgang konnte nicht vollständig abgeschlossen werden.</p>
          )}
          {logoutError && <p role="alert" className="rounded-xl border border-rose-300/15 bg-rose-300/[0.06] p-3 text-sm text-rose-200">{logoutError}</p>}
          {(user || signingOut) && (
            <button
              type="button"
              onClick={() => void handleSignOut()}
              disabled={signingOut}
              aria-busy={signingOut}
              className="btn btn-secondary w-full justify-center border-rose-200/15 text-rose-200 hover:bg-rose-200/[0.06] disabled:cursor-wait disabled:opacity-50 sm:w-auto"
            >
              <LogOut size={16} /> {signingOut ? 'Wird abgemeldet …' : 'Abmelden'}
            </button>
          )}
        </Section>
      )}

      {!user && (
        <Section icon={<Trash2 size={20} />} title="Lokale Daten">
          <p className="text-sm text-slate-400">
            Löscht Profil, Fortschritt, Verlauf, Bestenliste und Einstellungen auf diesem Gerät. Das kann nicht rückgängig gemacht werden.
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
      )}
    </div>
  );
}
