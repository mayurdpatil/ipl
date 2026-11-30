# Data and game invariants

Legacy source of truth: the specifically supplied `u947287113_db.sql`, not SQL files in source backup folders. The import extracts users, teams and venues only. Retained user/team IDs are preserved, 10 users stay active, six stay inactive, and only user ID 1 receives the admin role. The legacy role field is ignored because it gives all 16 users the same value.

| Table | Purpose |
| --- | --- |
| users | Private identity, explicit role, active status, versioned salted password hash, forced-change flag |
| sessions | Hashed opaque tokens with 12-hour expiry; revoked on reset/deactivation/password change |
| teams | All 32 retained teams; only active IPL teams available to new fixtures |
| venues | 13 retained venue names |
| matches | Two distinct teams, venue, full UTC epoch start time, 1/3/5 points and result |
| picks | One row per user/match; chosen team and 1–3 submissions |
| result_audit | Administrator and previous/new result when an outcome actually changes |
| login_attempts | Failed-login rate limits, independent of successful gameplay requests |

The 80 old matches, 706 picks and stored user ratings are not imported. League metadata from the old schema is represented by team competition labels; the active application is the new IPL game.

## Integrity

- Foreign keys protect retained relationships.
- `PRIMARY KEY(match_id,user_id)` prevents duplicate picks.
- A conditional UPSERT enforces the three-submission limit, scheduled state, chosen team membership and deadline atomically.
- Editing teams on a fixture with picks is rejected; deleting fixtures is atomic and only permitted without picks. Cancellation retains history.
- Result state validates the winner as one of the two playing teams.
- Rankings derive from completed-match outcomes, so corrections/retries do not double-award points. Equal points share a rank.
- Admin is allowed to inspect selections before start, as explicitly requested. Player APIs withhold other selections until start.
- API ownership comes from the session, not a submitted user ID.
- Imported passwords are replaced with the owner-requested temporary password `pass`, hashed with a separate random salt per account. Every user must change the temporary password before access to gameplay.
- No state-changing GET APIs, SQL string interpolation, raw password cookies or client-selected score awards.

The original SQL dump is never modified, executed against a cloud account, or copied into public assets by local setup.
