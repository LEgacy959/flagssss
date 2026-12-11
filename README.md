# FLAGORA

FLAGORA is a React and Vite country flag quiz.

## Prerequisites

- Node.js 18 or newer
- npm

## Development

```bash
npm install
npm run dev
```

## Tests

```bash
npm test
```

The tests cover country/flag data integrity, question generation and daily challenge consistency, and recovery of locally stored profiles.

## Production

```bash
npm run build
npm run preview
```

The build is written to `dist/`.

## Data and privacy

Guest profile data, settings, statistics, achievements, and game history stay in the browser under `flagora:v1`. An authenticated account loads and saves a separate progress document scoped to its Supabase user ID; its offline cache is stored under a user-specific local-storage key. Switching accounts never reads another account's cache, and guest data is not automatically imported. The profile page offers an explicitly confirmed import of guest history as a separate, unverified archive.

The private account-progress table is separate from the existing public leaderboard RPCs. The snapshot is client-synchronized private profile data, not proof that a game result is legitimate; do not use its XP, scores, or history as authoritative competitive values. Server-verified run handling is not part of this migration.

Before enabling account progress on a Supabase project, apply `supabase/migrations/20261211230000_account_progress.sql`. This migration is source-only and has not been applied to a local or remote database by this change.

Flag images are loaded from the external [FlagCDN](https://flagcdn.com/) service. An internet connection is therefore required to display flags.

## Deployment

Deploy the `dist/` directory to a static host.

### Vercel

Vercel may use the included `vercel.json`; the SPA rewrite sends routes to `index.html`.

### Netlify

Netlify may use the included `netlify.toml`, which runs `npm run build`, publishes `dist/`, and redirects routes to `index.html`.
