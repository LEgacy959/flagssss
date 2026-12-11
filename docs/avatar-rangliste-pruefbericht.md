# Prüfbericht: Avatar und globale Rangliste

## Git-Bestand

- Alle lokal vorhandenen Branches und die vom Remote gemeldeten Branch-Spitzen wurden geprüft. `origin/main` stand bei Beginn auf `d93383c`.
- `origin/supabase-online-platform` (`29aca28`) enthält unter anderem `20261210210000_online_core.sql`, `20261210220000_leaderboards.sql`, `20261210230000_action_rate_limits.sql`, Run-Edge-Functions und `supabase/tests/security_contract.sql`.
- `backup-local-auth` (`6d4948b`) enthält zusätzlich `20261211000000_service_role_least_privilege.sql`, `20261211010000_run_answer_context.sql`, `20261211020000_profile_avatars.sql`, `20261211182600_avatar_function_support.sql` sowie `avatar-storage` einschließlich Tests. Diese Dateien waren auf `main` nicht vorhanden.
- Der historische Avatar-Handler und seine Abhängigkeiten wurden wiederverwendet. Der Rate-Limiter hat hier einen eigenen Namen und eine eigene Tabelle, damit die bestehende `consume_game_action_limit`-Funktion nicht überschrieben werden muss.
- Die historischen Migrationen werden nicht blind übernommen: Sie setzen einen bestimmten Datenbankzustand voraus; insbesondere löscht und erstellt die alte Avatar-Migration die bestehende Ranglistenfunktion neu.

## Funktionsprüfung und Grenzen

- Die globale Rangliste ruft `get_leaderboard_page` und für angemeldete Benutzer `get_my_leaderboard_rank` auf. Die lokale Rangliste ist getrennt und nicht die Quelle der globalen Werte. Fehler, Laden und leere Ergebnisse sind unterscheidbar.
- Historisch aggregiert `aggregate_verified_game_run` nur `game_runs` mit `verified = true`; Schreibrechte für diese Daten sind auf Serverfunktionen beschränkt. Ob dies im Remote-Projekt tatsächlich so konfiguriert ist, ist **nicht geprüft**. Vor Einsatz muss die komplette Herkunft und Absicherung der Werte dort überprüft werden.
- Das aktuelle Gameplay in `src/pages/Game.tsx` verwendet die Online-Run-Services nicht. Lokale Spielrunden erscheinen daher nicht automatisch als verifizierte globale Ergebnisse. Lokale XP und Scores werden nicht in globale Ranglisten übertragen.
- Bei älteren RPC-/View-Versionen ohne `avatar_path` lädt das Frontend den öffentlichen Pfad aus `profiles`. Fehlen Spalte oder Leserechte, wird ein Fehler angezeigt statt ein Backend-Zustand angenommen.
- Der Handler prüft das Supabase-Token serverseitig, verwendet ausschließlich die daraus ermittelte Benutzer-ID, validiert WebP-Daten und Dimensionen und begrenzt Anfragen. Pfade anderer Benutzer werden zurückgewiesen; konkurrierende Profiländerungen verwenden bedingte Updates. Ein Löschen des alten öffentlichen Objekts kann fehlschlagen und wird dem Benutzer gemeldet.
- `20261211233000_avatar_backend.sql` ergänzt Bucket, Besitz-Constraint, restriktive Storage-Schreibpolicies, Rechte für den Handler und einen separaten Rate-Limiter. Sie setzt `public.profiles` voraus, bricht bei inkompatiblen Bucket-Einstellungen oder weiterhin bestehenden direkten Avatar-Spaltenrechten ab und ändert weder bestehende Ranglisten-RPCs noch die Profil-View. Das öffentliche Bucket macht hochgeladene Bilder öffentlich abrufbar.
- Es fand **keine Anwendung der Migration und kein Deployment** statt. PostgreSQL, Supabase CLI und Deno standen für eine lokale Datenbank-/Edge-Laufzeitprüfung nicht zur Verfügung. Handler- und Frontendtests verwenden Mocks; sie beweisen keine wirksamen Remote-RLS-Policies.
- Der frühere Testbefehl nannte mehrere auf `main` nicht vorhandene Testdateien; diese wurden nicht ausgeführt. Der Testbefehl nennt jetzt tatsächlich vorhandene Tests.

## Vor manuellen Supabase-Schritten erforderlich

In einer autorisierten Testumgebung zunächst einen Schema-Dump ohne Geheimnisse und die Migrationshistorie beschaffen und mit den historischen Dateien vergleichen. Insbesondere erforderlich:

1. Definitionen, Signaturen, Besitzer, `SECURITY DEFINER` und EXECUTE-Rechte von `get_leaderboard_page`, `get_my_leaderboard_rank`, `aggregate_verified_game_run`, `finalize_game_run`, `record_game_answer`, `issue_game_question`, `use_game_hint` und ggf. ihren aufgerufenen Funktionen; Trigger auf `game_runs` und alle Schreibpfade für `leaderboard_entries`, `profile_stats`, `game_runs` und `run_sessions`.
2. Spalten, Constraints, Views, Trigger, RLS-Aktivierung, sämtliche Policies und Tabellen-/Spaltenrechte inklusive Rollenvererbung und `PUBLIC` für `profiles`, `public_profiles`, `leaderboard_entries`, `game_runs`, `profile_stats` und `storage.objects`.
3. Bucket-Konfiguration und bestehende Objekte des Buckets `flagora-profile-avatars`, einschließlich aller existierenden Storage-Policies, die den Bucket betreffen könnten. Vorhandene Profilpfade auf Gültigkeit und Besitz prüfen; der neue Constraint ist für Altdaten `NOT VALID`.
4. Versionen und Quelltexte der tatsächlich deployten Run- und Avatar-Edge-Functions sowie deren JWT-Prüfung, damit kein unbekannter Serververtrag ersetzt wird. Keine Secrets oder Schlüssel in den Bericht oder ins Repository übernehmen.

Bis dieser Abgleich erfolgt ist, kann weder die Vertrauenswürdigkeit der globalen Werte noch die tatsächliche Avatar-Isolation im Remote-Projekt zugesichert werden. Fehlende oder abweichende Remote-Funktionen müssen anhand ihrer echten Definitionen separat angepasst werden; es wurden keine unbekannten Definitionen erfunden.

## Manuelle Schritte nach Prüfung

1. In einem separaten Testprojekt mit vergleichbarem Schema Migration `20261211233000_avatar_backend.sql` anwenden; vorhandene Migrationshistorie und mögliche Namenskonflikte zuvor prüfen. Bei einem Fehler stoppen, nicht Rechte oder Daten blind ändern.
2. SQL/RLS-Integrationstests mit zwei Testkonten und `anon` ausführen: direkte Storage-Inserts, -Updates und -Deletes für beide Konten müssen scheitern; direkte `avatar_path`-Updates ebenfalls. Über die Edge Function müssen nur eigene Uploads/Ersetzungen/Löschungen funktionieren. Öffentliche Lesezugriffe und bestehende andere Buckets dürfen nicht beeinträchtigt werden.
3. `avatar-storage` in der Testumgebung mit JWT-Verifikation deployen und echte Uploads, fremde Pfade, konkurrierende Änderungen, ungültige Bilder, Rate-Limits und Fehlerfälle testen. Die Supabase-verwalteten Serverumgebungsvariablen `SUPABASE_URL`, `SUPABASE_ANON_KEY` und `SUPABASE_SERVICE_ROLE_KEY` müssen auf dem Server verfügbar sein; der Service-Role-Key gehört niemals ins Frontend.
4. Authentifizierte und anonyme globale Ranglistenabfragen, Profil- und Avataransichten sowie verifizierte Run-End-to-End-Flows gegen die tatsächlichen RPCs testen. Insbesondere sicherstellen, dass keine clientseitigen Spielstände in verifizierte Aggregate gelangen.
5. Erst nach fachlicher Freigabe und expliziter Produktionsfreigabe Migration und Funktion separat für das richtige Projekt ausrollen. Dieses Arbeitsergebnis selbst führt keine Produktionsänderung durch.
