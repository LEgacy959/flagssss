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

## Friends

The friends page is a preview. Search, requests and blocking are disabled;
the preview does not call the friends backend. `friendsBackend` in
`src/lib/features.ts` records its disabled status. Enabling the friends backend
requires a separate implementation and a review of its server-side permissions;
changing the flag alone does not activate it.

## Data and privacy

Profile data, settings, statistics, achievements, and game history are saved in the browser's `localStorage` under `flagora:v1`. Data belongs to the current browser and origin; it is not sent to or shared with a backend.

The leaderboard is local-only. It aggregates saved runs from the current browser/device and does not contain a shared or global ranking. Clearing site data removes the saved data.

Flag images are loaded from the external [FlagCDN](https://flagcdn.com/) service. An internet connection is therefore required to display flags.

## Deployment

Deploy the `dist/` directory to a static host.

### Vercel

Vercel may use the included `vercel.json`; the SPA rewrite sends routes to `index.html`.

### Netlify

Netlify may use the included `netlify.toml`, which runs `npm run build`, publishes `dist/`, and redirects routes to `index.html`.
