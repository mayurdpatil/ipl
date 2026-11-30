PRAGMA foreign_keys = ON;
CREATE TABLE users (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 first_name TEXT NOT NULL,
 last_name TEXT NOT NULL DEFAULT '',
 email TEXT NOT NULL COLLATE NOCASE UNIQUE,
 password_hash TEXT NOT NULL,
 role TEXT NOT NULL DEFAULT 'player' CHECK(role IN ('admin','player')),
 active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
 must_change_password INTEGER NOT NULL DEFAULT 1 CHECK(must_change_password IN (0,1)),
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL
);
CREATE TABLE sessions (
 token_hash TEXT PRIMARY KEY,
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);
CREATE TABLE teams (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 name TEXT NOT NULL,
 abbreviation TEXT NOT NULL,
 logo TEXT NOT NULL DEFAULT '/assets/teams/placeholder.svg',
 color TEXT NOT NULL DEFAULT '#77e899',
 competition TEXT NOT NULL DEFAULT 'IPL',
 active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1))
);
CREATE TABLE venues (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE);
CREATE TABLE matches (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 home_team_id INTEGER NOT NULL REFERENCES teams(id),
 away_team_id INTEGER NOT NULL REFERENCES teams(id),
 venue TEXT NOT NULL,
 starts_at INTEGER NOT NULL,
 points INTEGER NOT NULL CHECK(points IN (1,3,5)),
 status TEXT NOT NULL DEFAULT 'scheduled' CHECK(status IN ('scheduled','completed','draw','cancelled')),
 winner_team_id INTEGER REFERENCES teams(id),
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL,
 CHECK(home_team_id <> away_team_id),
 CHECK((status = 'completed' AND winner_team_id IS NOT NULL AND winner_team_id IN (home_team_id,away_team_id)) OR (status <> 'completed' AND winner_team_id IS NULL))
);
CREATE INDEX matches_start ON matches(starts_at);
CREATE TABLE picks (
 match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 team_id INTEGER NOT NULL REFERENCES teams(id),
 attempts INTEGER NOT NULL DEFAULT 1 CHECK(attempts BETWEEN 1 AND 3),
 updated_at INTEGER NOT NULL,
 PRIMARY KEY(match_id,user_id)
);
CREATE INDEX picks_user ON picks(user_id);
CREATE TABLE result_audit (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
 admin_id INTEGER NOT NULL REFERENCES users(id),
 old_status TEXT NOT NULL,
 old_winner_id INTEGER,
 new_status TEXT NOT NULL,
 new_winner_id INTEGER,
 changed_at INTEGER NOT NULL
);
CREATE TABLE login_attempts (
 key TEXT PRIMARY KEY,
 failures INTEGER NOT NULL,
 reset_at INTEGER NOT NULL
);
