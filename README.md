# FLAGORA

FLAGORA is a React/Vite flag quiz with local guest play and optional Supabase accounts, cloud profiles, verified game results, and server-side leaderboards.

## Prerequisites

- Node.js 18 or newer
- npm

## Development

```bash
npm install
npm run dev
```

## Tests and checks

```bash
npm test
npm run typecheck
npm run build
```

The tests cover country/flag data integrity, question generation, daily challenge consistency, local profile recovery, server-side score rules, authentication messages, and the private legacy-data import format.

## Production

```bash
npm run build
npm run preview
```

The build is written to `dist/`.

## Local play and privacy

Guest profile data, settings, statistics, achievements, and game history stay in the browser's `localStorage` under `flagora:v1`. Local play remains available without Supabase.

When a user signs in, existing local statistics and recent history can be copied to a private, idempotent cloud archive. These historical local scores are explicitly unverified and never enter public profile totals or online leaderboards. Local data is not deleted when imported or when a network request fails. Verified online runs are stored separately.

Public profiles expose only a username, avatar, registration date, and aggregate play statistics. Email addresses are not public. The account deletion action requires a recent sign-in and deletes the account and related cloud records. Clearing browser site data removes local guest data.

Flag images are loaded from the external [FlagCDN](https://flagcdn.com/) service. An internet connection is therefore required to display flags.

## Optional Supabase setup

1. Create a Supabase project and copy its project URL and **anon/public** key into a local `.env.local` file:

   ```dotenv
   VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
   VITE_SUPABASE_ANON_KEY=YOUR_SUPABASE_ANON_KEY
   ```

   `.env.example` contains placeholders. Never put a service-role key in a `VITE_` variable, source file, or browser deployment variable.

2. Install/use the Supabase CLI, link the project, and apply the SQL migrations:

   ```bash
   npx supabase login
   npx supabase link --project-ref YOUR_PROJECT_REF
   npx supabase db push
   ```

   Migrations create profiles, private run sessions and history, RLS policies, leaderboard aggregates, and server-only score functions.

   For the database access contract tests, start a local Supabase stack and run `npx supabase test db`.

3. In **Authentication → URL Configuration**, set the production Site URL and add the exact local and production `/auth` callback URLs to the redirect allow list. Configure email delivery and keep email confirmations enabled. Test registration, verification, password recovery, and password reset with the deployed redirect URLs.

4. Deploy all authenticated Edge Functions:

   ```bash
   npx supabase functions deploy run-start
   npx supabase functions deploy run-answer
   npx supabase functions deploy run-next
   npx supabase functions deploy run-hint
   npx supabase functions deploy run-submit
   npx supabase functions deploy legacy-import
   npx supabase functions deploy delete-account
   ```

   Supabase Edge Functions need the project's `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` runtime secrets. Supabase supplies these in hosted functions; if using a custom runtime, configure them in its server-side secret manager. The service-role key must never be exposed to Vite or the browser.

5. Add the same URL and anon key to the hosting provider's frontend environment variables, then run `npm install`, `npm run dev`, and test both guest mode and signed-in play. The database and functions must be deployed before online features can work; with no frontend environment values, the game intentionally remains local-only.

### Score verification and limits

Question sessions and ordering are generated server-side. The client receives only the current flag and its current choices; the next question is returned only after the player advances. Each answer, hint use, and question advance is checked against the session. The server measures answer time, recalculates points/combos, stores the result once, applies per-user request limits, and uses UTC for the Daily Challenge. Direct client inserts and score edits are blocked by RLS and database grants.

Run creation is limited to 20 per user per hour. Server action buckets allow up to 120 answer submissions, 130 question advances, 30 hints, and 10 result submissions per minute; legacy imports are capped at 20 per hour, and account deletion at 3 attempts per day.

This is not a complete anti-cheat system: the current flag must be sent to a browser to render it, so a determined user can inspect client-visible data or automate the UI. Network latency affects server-timed scoring. Rate limits and validation reduce forged-score submissions but do not prove a human played. Imported local history is not trusted for rankings.

### Privacy and launch checklist

Before a public launch, review the privacy policy, lawful basis and retention periods, data-subject request handling, cookie/local-storage disclosures, email provider and data-processing agreements, and the deletion/backup-retention behavior with qualified counsel. Choose appropriate data-region and email settings. No Supabase credentials are included in this repository.

## Deployment

Deploy the `dist/` directory to a static host.

### Vercel

Vercel may use the included `vercel.json`; the SPA rewrite sends routes to `index.html`.

### Netlify

Netlify may use the included `netlify.toml`, which runs `npm run build`, publishes `dist/`, and redirects routes to `index.html`.
