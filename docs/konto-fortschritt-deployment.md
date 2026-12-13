# Kontofortschritt: Deployment und Rollback

Betrifft Branch `feature/account-progress`: Migration `supabase/migrations/20261213150000_account_progress_server.sql`, die Edge Functions `run-start`, `run-answer`, `run-next` und `run-submit` sowie das Frontend.

Jeder Schritt in Production braucht eine eigene, ausdrückliche Freigabe (siehe `CLAUDE.md`, Abschnitt 11).

## Reihenfolge beim Ausrollen

1. **Migration**, vor allem anderen.
   - Das Frontend ruft `get_my_account_progress` und `get_my_run_history` auf. Ohne Migration zeigen Statistik, Startseite und Kopfzeile „nicht verfügbar“.
   - `run-submit` begrenzt Time Attack nur noch auf die Fensterlänge. Die eigentliche Zeitprüfung macht `record_game_answer` aus dieser Migration.
2. **Edge Functions** `run-start`, `run-answer`, `run-next`, `run-submit`.
   - `_shared/http.ts` und `_shared/game.ts` werden mitgebündelt.
   - Andere Functions müssen nicht neu deployt werden: das neue Feld `code` in `ApiError` ist optional.
3. **Frontend** (Merge nach `main`, Vercel).
   - Es kommt auch mit alten Functions zurecht: `endsInMs` und `code` sind optional.
   - Es braucht aber zwingend die Migration.

Nie umgekehrt: neue Functions ohne Migration lassen Time-Attack-Antworten ohne Zeitprüfung zu.

## Vorher prüfen (nur lesend)

- `list_migrations` in Production endet bei `20261213140000_cloud_leaderboard`. Die Migration `20261213150000` ist noch nicht vorhanden.
- Die Funktionen `award_verified_run_xp`, `finalize_game_run`, `issue_game_question` und `record_game_answer` stimmen mit dem Repo überein. Vergleich per `md5(replace(prosrc, chr(13), ''))`; Production speichert die Rümpfe mit CRLF.
- Die deployten Edge Functions entsprechen dem Stand von Commit `7620716` (noch nicht geprüft).

## Grenzwerte

Zentral in `public.account_progress_config` (eine Zeile, für Clients nicht lesbar):

| Spalte | Standard | Wirkung |
| --- | --- | --- |
| `xp_per_run_max` | 1500 | Höchstens so viele XP pro Runde |
| `xp_per_day_max` | 10000 | Höchstens so viele XP pro Konto und UTC-Tag |
| `time_grace_seconds` | 10 | Zeitpuffer nach dem Time-Attack-Fenster für Antworten, die noch unterwegs sind |

Ändern (als Datenbank-Owner, ebenfalls freigabepflichtig):

```sql
update public.account_progress_config set xp_per_day_max = 12000, updated_at = now();
```

Die Änderung gilt ab der nächsten Wertung. Bereits vergebene XP bleiben unverändert.

## Rollback

Umgekehrte Reihenfolge:

1. **Frontend** auf das vorherige Vercel-Deployment zurücksetzen.
2. **Edge Functions** `run-start`, `run-answer`, `run-next`, `run-submit` vom Stand `7620716` neu deployen.
3. **Datenbank:** `supabase/rollback/20261213150000_account_progress_server.rollback.sql` einmal manuell als Owner ausführen.
   - Die Datei ist keine Migration und darf nicht nach `supabase/migrations/` kopiert werden.
   - Sie läuft in einer Transaktion.
   - Ist die Migration nicht angewendet, bricht sie ab, ohne etwas zu ändern.

Was der Datenbank-Rollback tut:

- Er stellt die vorherigen Funktionsrümpfe wieder her: `award_verified_run_xp` aus `20261213120000` (Pilot: nur World · Schwer) sowie `issue_game_question` und `record_game_answer` aus der Baseline. Rechte und `search_path` bleiben wie vorher.
- Er entfernt `get_my_account_progress`, `get_my_run_history`, `account_level_info` und `run_session_end_reason`.
- Er **löscht keine Daten**. Die Tabellen `account_stats`, `account_country_stats`, `account_mode_bests`, `account_achievements` und `account_progress_config` bleiben, ebenso der Index `verified_run_xp_user_awarded`. Die Tabellen sind für Clients und die Service-Role weiterhin gesperrt.

Getestet in `supabase/tests/accountProgressRollback.test.ts` (PGlite):

- Nach dem Rollback sind alle öffentlichen Funktionen mit Quelltext, `search_path`, `security definer` und Rechten identisch zu einer Datenbank ohne diese Migration.
- Alle Datenzeilen bleiben erhalten.
- Das Pilotverhalten gilt wieder.
- Ein zweiter Lauf bricht ab.

PGlite beweist kein echtes Supabase-Verhalten (JWT, Gateway, Rollen-Owner, Nebenläufigkeit).

### Was nach einem Rollback bleibt

- **XP-Einträge aus allen Modi:** Einträge in `verified_run_xp`, die während der Laufzeit vergeben wurden, bleiben bestehen. Sie zählen weiter in `get_my_verified_run_xp` und damit in der Pilot-Anzeige. Sie zu entfernen wäre eine Datenlöschung und braucht eine eigene Freigabe samt Sicherung.
- **Erneutes Aktivieren:** Die Migration bricht ab, wenn die Tabellen schon existieren. Zum Reaktivieren braucht es eine neue Migration, die nur die Funktionen neu anlegt. Die alte Migration nicht bearbeiten.
