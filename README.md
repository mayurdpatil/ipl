# mIPL

A private IPL prediction league for friends. Angular frontend, TypeScript Cloudflare Worker API, and a D1 SQL database. Local preview and production use the same Worker code and database schema. A private SQLite-backed Durable Object handles password hashing so the HTTP Worker can stay within its CPU allowance.

## Local preview

Use Node.js 22.18 or newer (`.node-version` selects 22).

```sh
npm ci
npm run setup:local -- --source /path/to/u947287113_db.sql
npm start
```

Open **http://127.0.0.1:8787**. The setup creates a local D1 database, not a cloud database. It preserves the 16 legacy users, 32 teams and 13 venues. Only the 10 active IPL teams are available for new fixtures. Administrator ID 1 remains the only admin; the other accounts are players. Six inactive accounts stay inactive.

The default temporary password is `pass`, as requested by the league owner. Account credentials are saved to **`.local/local-credentials.txt`** and `.local/local-credentials.json`, which are ignored by Git. Use the entry with ID 1 for administration. Every account must change its temporary password before accessing game data. No old MD5 passwords or browser password cookies are carried over.

The import script defaults to the supplied dump in the original developer's Downloads folder when `--source` is omitted. Pass an explicit path on another machine. The original dump is read without executing MySQL statements. Backups in `public_html` are not imported.

Local setup includes three labeled preview fixtures and imports **zero historical matches, predictions or scores**. Running setup again preserves the initialized database and current passwords. No seed/import script runs as part of application startup or deployment.

For frontend live reload, use two terminals after setup:

```sh
npm run dev:api
npm run dev
```

Open http://127.0.0.1:4201. The Angular dev server proxies `/api` to the local Worker on port 8787. `npm start` instead serves a production build and the API together on port 8787.

## Features and rules

- Private sign-in, mandatory first-login password change, password changes and logout. New passwords accept 4–128 characters with no character-type requirements.
- Three total team submissions per match: the initial pick plus two updates.
- Picks lock at the full start timestamp, enforced by the API and database statement. Display and admin scheduling use Asia/Kolkata (IST), independent of the computer timezone.
- Players see others' picks at match start. Admin can view early and also participate.
- Matches carry 1, 3 or 5 points. Correct picks receive those points; incorrect picks, draws and cancellations receive zero.
- Leaderboard totals are calculated from match results and picks. Retrying/correcting a result does not increment a mutable score counter.
- Admin manages fixtures, results, players, temporary password resets and team activation.
- Admin cannot deactivate the sole admin account. Deactivation preserves player/team history. Fixtures with picks are cancelled instead of deleted.
- Match and leaderboard pages refresh on demand; there are no paid sports APIs, uploads, downloads, payments or scheduled jobs.

## Checks

```sh
npm run check
npm test
npm run build
```

The API suite uses an isolated in-memory SQLite database and fictional accounts, never the imported-user database. It covers password rotation, inactive accounts, login rate limiting, pick ownership/limits, concurrent submissions, deadlines, pick visibility, admin permissions, fixture validation, result idempotence/correction, session revocation, and cross-origin mutations.

## Project structure

- `src/`: responsive Angular application.
- `worker/`: authenticated API, validation and password/session handling.
- `migrations/`: versioned D1 schema.
- `scripts/`: private legacy-data extraction/import and deployment checks.
- `tests/`: API integration tests.
- `public/assets/teams/`: retained team logos and a new-team fallback icon.
- `.local/`: ignored private imports and temporary credentials.
- `.wrangler/`: ignored local D1 runtime state.

## Cloud deployment

Live test site: [mIPL](https://mipl.mayurdpatil11.workers.dev). Cloudflare Builds is connected to `mayurdpatil/ipl`, branch `main`. Code deployments preserve the cloud database; local data changes are not synchronized automatically.

The Worker is configured for the separate `mipl-db` D1 database and `PasswordHasher` Durable Object. Read [deployment instructions](docs/DEPLOYMENT.md) before changing the cloud setup or connecting GitHub auto-deploy.

Password hashes retain the original memory-hard scrypt parameters. Hashing and verification run in the private Durable Object, whose default CPU budget is 30 seconds per invocation; the HTTP Worker awaits its response. The hasher serializes requests and stores no passwords or hashes. Free-plan Workers, D1 and Durable Object quotas still apply.

Keep SQL dumps, temporary passwords, `.dev.vars`, `.local/` and local database files out of Git and public assets.
