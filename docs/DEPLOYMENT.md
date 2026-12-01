# Cloudflare deployment preparation

The local application is the review milestone. Do not attach production to the housing Worker or database. Use the separate `mayurdpatil/ipl` repository and Worker name **mipl**.

## 1. Authentication architecture and checks

Passwords use native `node:crypto.scrypt`, with per-user random 16-byte salts, N=16384, r=8, p=5, 32-byte keys and a 32 MiB memory allowance. Sessions use random opaque cookies; only SHA-256 session-token digests are stored in D1.

The initial cloud test measured roughly 170–420 ms CPU for password operations. This exceeds the ordinary Workers Free request budget even though initial requests succeeded. Password operations therefore run in the private `PASSWORD_HASHER` binding, using the SQLite-backed `PasswordHasher` Durable Object declared in `wrangler.json`. Its default per-invocation CPU budget is 30 seconds, including on Free. The HTTP Worker awaits the result and performs only validation, authorization and database work.

The hasher has no public route, does not use storage, and logs no credentials. Requests are serialized to bound concurrent memory usage. Do not remove the binding, move hashing back into HTTP handlers, or weaken the hash parameters to meet quotas. The same binding runs in local Wrangler development. Recheck outer Worker CPU metrics if changing authentication.

Cloud verification on 2026-12-01 passed login, mandatory password changes, account creation/reset, session revocation and pick limits. After the move, sampled outer-Worker CPU was mostly 1–7.5 ms, with one 10.701 ms outlier and no CPU-limit errors. This is a small smoke test, not a guarantee for every request or future traffic; monitor usage and errors. GraphQL schema descriptions confirm CPU quantiles are reported in microseconds.

Free Durable Objects include 100,000 requests and 13,000 GB-seconds per day. Quotas apply across the account; exceeding a free allowance causes operations to fail until reset, rather than creating an automatic paid upgrade.

References:
- https://developers.cloudflare.com/workers/runtime-apis/nodejs/crypto/
- https://developers.cloudflare.com/workers/platform/limits/
- https://developers.cloudflare.com/durable-objects/platform/limits/
- https://developers.cloudflare.com/durable-objects/platform/pricing/

## 2. Create the production database

For a fresh Cloudflare account (the current account already has `mipl-db`):

```sh
npx wrangler login
npx wrangler d1 create mipl-db
```

Replace the placeholder `database_id` in `wrangler.json` with the returned ID. Keep `APP_ENV` set to `production` in that file; `.dev.vars` overrides it only for local development.

Apply the schema once:

```sh
npx wrangler d1 migrations apply mipl-db --remote
```

## 3. Prepare the private production import

```sh
npm run setup:local -- --source /path/to/u947287113_db.sql --production-export
```

This creates `.local/production-import.sql` and `.local/production-credentials.txt` without contacting Cloudflare. It uses the owner-requested temporary password `pass`, generates separate salted hashes for each account, and includes no preview fixtures or legacy gameplay.

Review counts and import **once** into the empty production database:

```sh
npx wrangler d1 execute mipl-db --remote --file .local/production-import.sql
```

Privately distribute temporary credentials to each player. Do not commit or publish these files. Original source/dump backups remain untouched.

## 4. Verify and publish

```sh
npm run check
npm test
npm run deploy
```

`npm run deploy` refuses the placeholder database ID. Before launch, test the authentication binding and review outer Worker CPU as described in step 1. Confirm the first-login password change, admin account, active-player count, team roster, empty leaderboard and all game rules in production.

## 5. Enable GitHub auto-deployment

In Cloudflare Workers & Pages, connect repository `mayurdpatil/ipl`:

| Setting | Value |
| --- | --- |
| Worker name | `mipl` |
| Branch | `main` |
| Root | `/` |
| Build command | `npm run build` |
| Deploy command | `npm run deploy:check && npx wrangler deploy` |

Node 22 comes from `.node-version`. The database is persistent and is not re-imported by deployments. Future schema migrations must be reviewed and applied separately before code that needs them. No reset, seed, demo-fixture import or credential generation is part of CI.

Use a new free `workers.dev` address initially. Attach a separate chosen domain/subdomain after verifying the app; changing housing's domain is not required.

## Current-data test deployment

The initial online test uses the current local users, teams, venues, matches and picks. Export only those application tables, without local sessions or failed-login buckets:

```sh
npx wrangler d1 export mipl-db --local --no-schema --table users teams venues matches picks result_audit --output .local/cloud-import-current-data.sql
```

Import only into the initialized empty target database. This is a one-time transfer, not a deployment script. Later code deployments preserve cloud data; later local edits are not synchronized to the cloud database.

To clear disposable online gameplay later while retaining users and teams, run in the D1 console for `mipl-db`:

```sql
DELETE FROM result_audit;
DELETE FROM picks;
DELETE FROM matches;
```

These statements clear all online game history. Leaderboard points derive from those records and return to zero. No reset command runs automatically.
