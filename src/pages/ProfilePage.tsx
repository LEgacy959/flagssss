import { FormEvent, useEffect, useRef, useState } from 'react';
import { CalendarDays, Check, Cloud, LogOut, Save, ShieldAlert, Swords } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Avatar } from '../components/Avatar';
import { AvatarEditor } from '../components/AvatarEditor';
import { Empty } from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { useCloudSync } from '../context/CloudSyncContext';
import { AVATAR_STYLES, AvatarKey, getMyProfile, getPublicProfile, PublicProfile, updateMyProfile } from '../services/profileService';
import { GameRun, getLatestLegacyHistory, getMyGameHistory } from '../services/historyService';
import type { LegacySnapshot } from '../lib/legacySnapshot.ts';
import { authErrorMessage } from '../lib/authErrors';
import { deleteMyAccount } from '../services/accountService';
import { isValidAvatarPath } from '../../supabase/functions/_shared/avatar.ts';

const MODE_LABELS: Record<GameRun['mode'], string> = {
  world: 'World',
  continent: 'Kontinent',
  endless: 'Endless',
  time: 'Time Attack',
  survival: 'Survival',
  choice: 'Multiple Choice',
  hardcore: 'Hardcore',
  daily: 'Daily Challenge',
};

export default function ProfilePage() {
  const { userId } = useParams();

  return (
    <>
      {!userId && <AccountSignOut />}
      <ProfileContent />
    </>
  );
}

function AccountSignOut() {
  const { enabled, loading: authLoading, user, signOut } = useAuth();
  const navigate = useNavigate();
  const [signingOut, setSigningOut] = useState(false);
  const [logoutError, setLogoutError] = useState<string | null>(null);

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

  if (!enabled || authLoading || (!user && !signingOut && !logoutError)) return null;

  return (
    <section className="card mx-auto mb-6 max-w-5xl space-y-4">
      <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-white">
        <LogOut size={20} className="text-neon-cyan" /> Konto
      </h2>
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
    </section>
  );
}

function ProfileContent() {
  const { userId } = useParams();
  const { user, enabled, loading: authLoading } = useAuth();
  const cloudSync = useCloudSync();
  const navigate = useNavigate();
  const ownProfile = !userId || userId === user?.id;
  const profileId = userId ?? user?.id;
  const [profile, setProfile] = useState<PublicProfile | null>(null);
  const [failedAvatarPath, setFailedAvatarPath] = useState<string | null>(null);
  const avatarRevision = useRef(0);
  const [history, setHistory] = useState<GameRun[]>([]);
  const [legacyHistory, setLegacyHistory] = useState<LegacySnapshot['history']>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [username, setUsername] = useState('');
  const [avatarKey, setAvatarKey] = useState<AvatarKey>('indigo');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteConfirmation, setDeleteConfirmation] = useState('');
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    let active = true;
    async function load() {
      if (authLoading) return;
      if (!enabled || !profileId || !user || (!ownProfile && user.is_anonymous)) {
        setLoading(false);
        return;
      }
      setLoading(true);
      setError(null);
      const avatarRevisionAtStart = avatarRevision.current;
      try {
        const [profileResult, statsResult, historyResult, legacyHistoryResult] = await Promise.all([
          ownProfile ? getMyProfile(profileId) : Promise.resolve(null),
          getPublicProfile(profileId),
          ownProfile ? getMyGameHistory(profileId) : Promise.resolve([]),
          ownProfile ? getLatestLegacyHistory(profileId) : Promise.resolve([]),
        ]);
        if (!active) return;
        const mergedProfile = ownProfile && profileResult && statsResult
          ? {
              ...statsResult,
              username: profileResult.username,
              avatar_key: profileResult.avatar_key,
              avatar_path: profileResult.avatar_path,
              created_at: profileResult.created_at,
            }
          : statsResult;
        if (!mergedProfile) {
          setProfile(null);
          setHistory([]);
          return;
        }
        setProfile((current) => (
          current && current.id === mergedProfile.id && avatarRevision.current !== avatarRevisionAtStart
            ? { ...mergedProfile, avatar_path: current.avatar_path }
            : mergedProfile
        ));
        setHistory(historyResult);
        setLegacyHistory(legacyHistoryResult);
        setUsername(mergedProfile.username);
        setAvatarKey(mergedProfile.avatar_key);
      } catch (loadError) {
        if (active) setError(authErrorMessage(loadError));
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [authLoading, cloudSync.status, enabled, ownProfile, profileId, user]);

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user || saving) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await updateMyProfile(user.id, username, avatarKey);
      setProfile((current) => current && { ...current, username: updated.username, avatar_key: updated.avatar_key });
      setUsername(updated.username);
      setNotice('Dein Profil wurde gespeichert.');
    } catch (saveError) {
      setError(authErrorMessage(saveError));
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteAccount() {
    if (!user || deleting || deleteConfirmation !== 'LÖSCHEN') return;
    setDeleting(true);
    setError(null);
    try {
      await deleteMyAccount();
      navigate('/', { replace: true });
    } catch (deleteError) {
      setError(authErrorMessage(deleteError));
      setDeleting(false);
    }
  }

  if (!enabled) {
    return <Empty icon={<Cloud size={38} />} title="Cloud-Profil nicht verfügbar" text="Online-Funktionen sind noch nicht eingerichtet. Deine lokalen Spielergebnisse bleiben erhalten." action={<Link to="/play" className="btn btn-primary">Als Gast spielen</Link>} />;
  }
  if (!user && ownProfile) {
    return <Empty icon={<Cloud size={38} />} title="Melde dich an" text="Mit einem Konto kannst du dein Profil und verifizierte Cloud-Ergebnisse ansehen." action={<Link to="/auth" className="btn btn-primary">Anmelden</Link>} />;
  }
  if (!authLoading && !ownProfile && (!user || user.is_anonymous)) {
    return <Empty icon={<Cloud size={38} />} title="Melde dich an" text="Freundesprofile sind nur für angemeldete Nutzer mit einem regulären Konto sichtbar." action={<Link to="/auth" className="btn btn-primary">Anmelden oder registrieren</Link>} />;
  }

  if (loading) return <div role="status" className="py-16 text-center text-sm text-slate-400">Profil wird geladen …</div>;
  if (error && !profile) return <div role="alert" className="card border-rose-300/15 p-5 text-sm text-rose-200">{error}</div>;
  if (!profile) return <Empty icon={<Cloud size={38} />} title="Profil nicht gefunden" text="Dieses Profil ist nicht verfügbar." />;

  const publicStats = profile;
  const memberSince = new Date(profile.created_at).toLocaleDateString('de-DE', { year: 'numeric', month: 'long' });

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <header className="card flex flex-col gap-5 p-5 sm:flex-row sm:items-center sm:p-7">
        <Avatar username={profile.username} avatarKey={profile.avatar_key} avatarPath={profile.avatar_path} size="lg" onLoadError={setFailedAvatarPath} />
        <div className="min-w-0 flex-1">
          <p className="eyebrow">{ownProfile ? 'Dein Flagmania-Profil' : 'Spielerprofil'}</p>
          <h1 className="mt-1 truncate font-display text-3xl font-semibold text-white">{profile.username}</h1>
          <p className="mt-2 flex items-center gap-2 text-sm text-slate-400"><CalendarDays size={15} /> Dabei seit {memberSince}</p>
        </div>
        {ownProfile && <span className="chip"><Cloud size={14} className="mr-1.5" /> Cloud-Konto</span>}
      </header>

      {profile.avatar_path && (!isValidAvatarPath(profile.avatar_path) || failedAvatarPath === profile.avatar_path) && (
        <div role="alert" className="rounded-xl border border-amber-300/15 bg-amber-300/[0.06] p-3 text-sm text-amber-200">
          Das Profilbild konnte nicht geladen werden. Bitte prüfe die Verbindung und lade die Seite erneut.
        </div>
      )}
      {error && <div role="alert" className="rounded-xl border border-rose-300/15 bg-rose-300/[0.06] p-3 text-sm text-rose-200">{error}</div>}
      {notice && <div role="status" className="rounded-xl border border-emerald-300/15 bg-emerald-300/[0.06] p-3 text-sm text-emerald-200">{notice}</div>}

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          ['Spiele', publicStats.games_played.toLocaleString('de-DE')],
          ['Gesamtpunkte', publicStats.total_points.toLocaleString('de-DE')],
          ['Bestscore', publicStats.best_score.toLocaleString('de-DE')],
          ['Genauigkeit', `${Math.round(publicStats.accuracy * 100)} %`],
        ].map(([label, value]) => (
          <div className="card p-4 sm:p-5" key={label}>
            <p className="text-xs font-medium text-slate-400">{label}</p>
            <p className="mt-2 font-display text-2xl font-semibold text-white">{value}</p>
          </div>
        ))}
      </section>

      {ownProfile && (
        <section className="card p-5 sm:p-6">
          <div className="mb-5">
            <h2 className="font-display text-lg font-semibold text-white">Profil anpassen</h2>
            <p className="mt-1 text-sm text-slate-400">Dein Anzeigename und Profilbild sind öffentlich. Deine E-Mail-Adresse bleibt privat.</p>
          </div>
          <form onSubmit={handleSave} className="space-y-5">
            <label className="block max-w-sm space-y-2 text-sm font-medium text-slate-300">
              Nutzername
              <input value={username} onChange={(event) => setUsername(event.target.value)} minLength={3} maxLength={20} pattern="[A-Za-z0-9_]+" required className="input w-full" autoComplete="nickname" />
              <span className="block text-xs font-normal text-slate-500">3–20 Zeichen: Buchstaben, Zahlen und Unterstriche.</span>
            </label>
            <fieldset>
              <legend className="mb-3 text-sm font-medium text-slate-300">Avatar-Farbe</legend>
              <div className="flex flex-wrap gap-3">
                {AVATAR_STYLES.map((style) => (
                  <button
                    key={style.key}
                    type="button"
                    onClick={() => setAvatarKey(style.key)}
                    aria-label={`${style.key} Avatar-Farbe`}
                    aria-pressed={avatarKey === style.key}
                    className={`grid h-11 w-11 place-items-center rounded-2xl border ${style.className} ${avatarKey === style.key ? 'border-white ring-2 ring-white/60 ring-offset-2 ring-offset-ink-950' : 'border-white/10 opacity-70 hover:opacity-100'}`}
                  >
                    {avatarKey === style.key && <Check size={18} className="text-white" />}
                  </button>
                ))}
              </div>
            </fieldset>
            <div className="space-y-3 border-t border-white/[0.08] pt-5">
              <div>
                <h3 className="font-medium text-white">Profilbild</h3>
                <p className="mt-1 text-xs text-slate-400">Das Bild wird in deinem Profil und in öffentlichen Ranglisten angezeigt.</p>
              </div>
              {user && (
                <AvatarEditor
                  userId={user.id}
                  username={profile.username}
                  avatarKey={avatarKey}
                  avatarPath={profile.avatar_path}
                  onAvatarPathChange={(avatar_path) => {
                    avatarRevision.current += 1;
                    setProfile((current) => (current?.id === user.id ? { ...current, avatar_path } : current));
                  }}
                />
              )}
            </div>
            <button type="submit" disabled={saving} className="btn btn-primary disabled:opacity-50"><Save size={16} /> {saving ? 'Speichert …' : 'Änderungen speichern'}</button>
          </form>
        </section>
      )}

      {ownProfile && (
        <section className="card border-amber-200/10 p-5 sm:p-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
            <div className="min-w-0 flex-1">
              <p className="eyebrow">Lokale Datenübernahme</p>
              <h2 className="mt-1 font-display text-lg font-semibold text-white">Cloud-Synchronisierung</h2>
              <p className="mt-1 text-sm leading-6 text-slate-400">{cloudSync.message ?? 'Lokale Statistiken bleiben auf diesem Gerät und können privat in dein Konto übernommen werden.'}</p>
              {cloudSync.status === 'synced' && cloudSync.historyCount > 0 && <p className="mt-1 text-xs text-slate-500">{cloudSync.historyCount} lokale Runden als nicht verifiziertes Archiv gespeichert.</p>}
            </div>
            <button type="button" onClick={() => void cloudSync.retry()} disabled={cloudSync.status === 'syncing'} className="btn btn-secondary shrink-0 disabled:opacity-50">
              <Cloud size={16} /> {cloudSync.status === 'syncing' ? 'Synchronisiert …' : cloudSync.status === 'failed' ? 'Erneut versuchen' : 'Jetzt synchronisieren'}
            </button>
          </div>
          {cloudSync.status === 'failed' && <p role="alert" className="mt-3 text-xs text-amber-200">Deine lokalen Daten wurden nicht gelöscht. Behebe die Verbindung und starte den Import erneut.</p>}
        </section>
      )}

      <section className="card p-5 sm:p-6">
        <div className="mb-5 flex items-center gap-3">
          <Swords size={19} className="text-sky-200" />
          <div>
            <h2 className="font-display text-lg font-semibold text-white">Verifizierte Cloud-Spiele</h2>
            <p className="text-sm text-slate-400">Neueste Ergebnisse, geprüft vor Aufnahme in die Online-Rangliste.</p>
          </div>
        </div>
        {history.length === 0 ? (
          <p className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-4 text-sm text-slate-400">Noch keine verifizierten Cloud-Spiele.</p>
        ) : (
          <ol className="divide-y divide-white/[0.06]">
            {history.map((run) => (
              <li key={run.id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                <div>
                  <p className="font-medium text-white">{MODE_LABELS[run.mode]}{run.continent ? ` · ${run.continent}` : ''}</p>
                  <p className="mt-1 text-xs text-slate-500">{new Date(run.submitted_at).toLocaleString('de-DE')} · {run.correct}/{run.total_questions} richtig · {Math.round((run.correct / run.total_questions) * 100)} %</p>
                </div>
                <div className="text-right">
                  <p className="font-display text-lg font-semibold text-white">{run.score.toLocaleString('de-DE')} Pkt.</p>
                  <p className="text-xs text-slate-500">{run.duration_ms < 60000 ? `${Math.round(run.duration_ms / 1000)} s` : `${Math.floor(run.duration_ms / 60000)} min`}</p>
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>

      {ownProfile && (
        <section className="card p-5 sm:p-6">
          <div className="mb-4">
            <h2 className="font-display text-lg font-semibold text-white">Importierter lokaler Verlauf</h2>
            <p className="mt-1 text-sm text-slate-400">Privates Archiv aus deinem Gerät. Diese alten Scores werden nicht in globale Ranglisten übernommen.</p>
          </div>
          {legacyHistory.length === 0 ? (
            <p className="text-sm text-slate-500">Noch keine lokalen Altdaten importiert.</p>
          ) : (
            <ol className="divide-y divide-white/[0.06]">
              {legacyHistory.slice(0, 10).map((run, index) => {
                const questions = run.correct + run.wrong;
                const approximateSeconds = Math.round(run.averageAnswerSeconds * questions);
                return (
                  <li key={`${run.date}-${run.mode}-${index}`} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                    <div>
                      <p className="font-medium text-white">{MODE_LABELS[run.mode]}</p>
                      <p className="mt-1 text-xs text-slate-500">{new Date(run.date).toLocaleString('de-DE')} · {run.correct}/{questions} richtig · {questions ? Math.round((run.correct / questions) * 100) : 0} %</p>
                    </div>
                    <div className="text-right">
                      <p className="font-display text-lg font-semibold text-white">{run.score.toLocaleString('de-DE')} Pkt.</p>
                      <p className="text-xs text-slate-500">ca. {approximateSeconds} s · lokal</p>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </section>
      )}

      {ownProfile && (
        <section className="card border-rose-300/10 p-5 sm:p-6">
          <h2 className="font-display text-lg font-semibold text-white">Konto löschen</h2>
          <p className="mt-1 text-sm leading-6 text-slate-400">Dein Konto und alle Cloud-Profile, verifizierten Spiele und importierten Archive werden dauerhaft gelöscht. Lokale Daten auf diesem Gerät bleiben erhalten.</p>
          {!deleteOpen ? (
            <button type="button" onClick={() => setDeleteOpen(true)} className="btn btn-secondary mt-4 border-rose-200/15 text-rose-200 hover:bg-rose-200/[0.06]"><ShieldAlert size={16} /> Konto dauerhaft löschen</button>
          ) : (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void handleDeleteAccount();
              }}
              className="mt-4 space-y-3"
            >
              <label className="block max-w-sm space-y-2 text-sm text-slate-300">
                Zur Bestätigung <strong>LÖSCHEN</strong> eingeben
                <input value={deleteConfirmation} onChange={(event) => setDeleteConfirmation(event.target.value)} className="input w-full" autoComplete="off" required />
              </label>
              <div className="flex flex-wrap gap-2">
                <button type="submit" disabled={deleting || deleteConfirmation !== 'LÖSCHEN'} className="btn btn-secondary border-rose-200/15 text-rose-200 disabled:opacity-40">{deleting ? 'Konto wird gelöscht …' : 'Endgültig löschen'}</button>
                <button type="button" disabled={deleting} onClick={() => { setDeleteOpen(false); setDeleteConfirmation(''); }} className="btn btn-ghost">Abbrechen</button>
              </div>
            </form>
          )}
        </section>
      )}
    </div>
  );
}
