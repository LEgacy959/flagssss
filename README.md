# Flagmania

Flagmania (formerly FLAGORA) is a React and Vite country flag quiz. Slogan: "Know the world. Guess the flag."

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

## Friends

Registered, non-anonymous users can search exact usernames, manage friendship
requests and friends, and block or unblock accounts. The server derives the
account from the authenticated session, rejects direct friendship-table access,
serializes changes per pair, and limits search and actions per account.
Blockings prevent friend requests and hide the blocker from friend search.

Profile access is restricted to the caller and accepted friends; blocking hides
profiles in both directions. The old public leaderboard API is disabled so that
it cannot bypass username-search limits or blocks. The local leaderboard remains
available. Public avatar URLs remain accessible to anyone who already has them.
To temporarily disable friend interactions, set `friendsBackend` to `false` in
`src/lib/features.ts` and rebuild. This UI flag does not restrict backend APIs.

Both `20261212120000_friends.sql` and `20261212130000_friends_profile_access.sql`
must be applied before enabling friends. The second migration targets the
verified production profile policy, view and leaderboard function; review
schema compatibility and view ownership before applying it elsewhere. The
included PGlite tests are not a replacement for real Supabase JWT, gateway and
concurrency testing. The integration suite requires an isolated local Supabase
instance, and refuses production URLs; Docker Desktop, WSL and Supabase CLI
were not available in the development environment.

## Data and privacy

Local profile data, settings, statistics, achievements, and game history are saved in the browser's `localStorage` under `flagora:v1`. When Supabase is configured, account data, profiles, avatars and friendship data are also accessed through Supabase.

The leaderboard is local-only. It aggregates saved runs from the current browser/device and does not contain a shared or global ranking. Clearing site data removes the saved data.

Flag images are loaded from the external [FlagCDN](https://flagcdn.com/) service. An internet connection is therefore required to display flags.

## Deployment

Deploy the `dist/` directory to a static host.

### Vercel

Vercel may use the included `vercel.json`; the SPA rewrite sends routes to `index.html`.

### Netlify

Netlify may use the included `netlify.toml`, which runs `npm run build`, publishes `dist/`, and redirects routes to `index.html`.
