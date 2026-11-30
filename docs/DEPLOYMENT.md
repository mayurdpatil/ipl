# Cloudflare deployment preparation

The local application is the review milestone. Do not attach production to the housing Worker or database. Use the separate `mayurdpatil/ipl` repository and Worker name **mipl**.

## 1. Validate authentication on the intended plan

Passwords use native `node:crypto.scrypt`, with per-user random 16-byte salts, N=16384, r=8, p=5, 32-byte keys and a 32 MiB memory allowance. This is an OWASP-listed scrypt parameter set. Passwords and hashes are never returned by account APIs. Sessions use random opaque cookies; only SHA-256 session-token digests are stored in D1.

Cloudflare documents scrypt support through Node compatibility. The Workers Free plan allows 10 ms of CPU per request. A local sign-in succeeds, but its wall-clock latency is not a production CPU benchmark. Use an isolated staging Worker/D1 and fictional test accounts to measure actual password verification and first-login password changes before claiming a free production launch. Do not seed personal data into staging merely to benchmark hashing.

If the secure hash exceeds Free CPU, choose managed authentication that supports the required account/password flow, or explicitly approve a paid Workers plan. Do not lower hashing strength to meet the Free quota. Production launch depends on resolving this check.

References:
- https://developers.cloudflare.com/workers/runtime-apis/nodejs/crypto/
- https://developers.cloudflare.com/workers/platform/limits/
- https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html#scrypt

## 2. Create the production database

After local review and the authentication decision:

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

`npm run deploy` refuses the placeholder database ID. Before launch, also complete the authentication check in step 1. Confirm the first-login password change, admin account, active-player count, team roster, empty leaderboard and all game rules in production.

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
