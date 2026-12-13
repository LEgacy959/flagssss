# Rekonstruierte Supabase-Baseline (nur Referenz / lokaler Aufbau)

Dieses Verzeichnis enthält die aus dem lokalen Git-Branch `backup-local-auth` (`6d4948b`) rekonstruierten Basis-Migrationen, die in `supabase/migrations/` gefehlt haben. Sie liegen **bewusst getrennt** von `supabase/migrations/`, damit ein `supabase db push` sie nicht ungeprüft gegen eine bereits existierende Produktionsdatenbank ausführt.

## Enthaltene Dateien (Basisstand)

1. `20261210210000_online_core.sql` – Tabellen `profiles`, `profile_stats`, `run_sessions`, `game_runs`, `legacy_imports`, View `public_profiles`, Trigger `on_auth_user_created`, RPCs `create_game_run` und `finalize_game_run`.
2. `20261210220000_leaderboards.sql` – Tabelle `leaderboard_entries`, Trigger `aggregate_verified_game_run`, RPCs `use_game_hint`, `record_game_answer`, `issue_game_question`, `get_leaderboard_page`, `get_my_leaderboard_rank`.
3. `20261210230000_action_rate_limits.sql` – Tabelle `game_action_rate_limits`, Funktion `consume_game_action_limit`.
4. `20261211000000_service_role_least_privilege.sql` – Eingeschränkte `service_role`-Tabellen- und Spaltenrechte.
5. `20261211010000_run_answer_context.sql` – RPC `get_run_answer_context`.

Hinweis: Produktion führt die Avatar-Migrationen unter den Versionen `20261211020000_profile_avatars` und `20261211182600_avatar_function_support`. Der rekonstruierte Ersatz `20261211233000_avatar_backend.sql` und `20261211234500_avatar_cleanup.sql` liegt deshalb **hier** (nicht in `supabase/migrations/`), damit `supabase db push` ihn nicht als neue, nicht idempotente Versionen gegen Produktion ausführt. Er dient nur lokalen PGlite-Tests.

## Vorgeschlagene XP-Ergänzung

- `20261212170000_finalize_run_xp_proposal.sql` – Entwurf für die Anpassung von `finalize_game_run` (erzwingt vollständige feste Runden `world`/`continent`/`choice`/`daily` unter `FOR UPDATE`-Sperre und ruft `award_verified_run_xp` transaktional nur für reguläre, nicht-anonyme Konten auf).
- **Status:** Nicht auf Produktion angewendet. Vor einer Übernahme in `supabase/migrations/` muss `finalize_game_run` mit der tatsächlich in Produktion deployten Funktionsdefinition abgeglichen werden.
