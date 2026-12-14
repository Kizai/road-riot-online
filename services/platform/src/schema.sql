-- Scoped to this project's database. Take the lock inside the startup transaction.
SELECT pg_advisory_xact_lock(hashtext('rro:platform:schema'));
CREATE TABLE IF NOT EXISTS rro_users (
    id text PRIMARY KEY,
    email text NOT NULL UNIQUE,
    nickname text NOT NULL,
    password_hash text,
    google_sub text UNIQUE,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (num_nonnulls(password_hash, google_sub) = 1)
);

CREATE TABLE IF NOT EXISTS rro_results (
    match_id text NOT NULL,
    user_id text NOT NULL REFERENCES rro_users(id),
    rank integer NOT NULL CHECK (rank > 0),
    finish_seconds double precision NOT NULL CHECK (finish_seconds >= 0 AND finish_seconds < 'Infinity'),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (match_id, user_id)
);
CREATE INDEX IF NOT EXISTS rro_results_by_player
    ON rro_results(user_id, created_at DESC, match_id);

ALTER TABLE rro_users ADD COLUMN IF NOT EXISTS credits integer NOT NULL DEFAULT 1200 CHECK (credits >= 0);
ALTER TABLE rro_users ADD COLUMN IF NOT EXISTS owned integer NOT NULL DEFAULT 0;
ALTER TABLE rro_users ADD COLUMN IF NOT EXISTS kit integer NOT NULL DEFAULT 0 CHECK (kit BETWEEN 0 AND 14);
CREATE TABLE IF NOT EXISTS rro_solo (
 ticket text PRIMARY KEY,
 user_id text NOT NULL REFERENCES rro_users(id),
 route integer NOT NULL, grid integer NOT NULL, seed bigint NOT NULL, kit integer NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS rro_solo_player ON rro_solo(user_id,created_at);

-- Restore earned points for pre-leaderboard accounts using the original unlock prices.
ALTER TABLE rro_users ADD COLUMN IF NOT EXISTS earned integer;
UPDATE rro_users SET earned = GREATEST(0, credits - 1200
    + ((owned >> 1) & 1)*500 + ((owned >> 2) & 1)*1000
    + ((owned >> 4) & 1)*300 + ((owned >> 5) & 1)*450
    + ((owned >> 6) & 1)*350 + ((owned >> 7) & 1)*400)
WHERE earned IS NULL;
ALTER TABLE rro_users ALTER COLUMN earned SET DEFAULT 0, ALTER COLUMN earned SET NOT NULL;
CREATE INDEX IF NOT EXISTS rro_points ON rro_users(earned DESC, id) WHERE earned>0;

CREATE TABLE IF NOT EXISTS rro_best (
    route integer NOT NULL,
    user_id text NOT NULL REFERENCES rro_users(id),
    millis integer NOT NULL CHECK(millis>0),
    online boolean NOT NULL,
    PRIMARY KEY(route,user_id)
);
CREATE INDEX IF NOT EXISTS rro_fastest ON rro_best(route,millis,user_id);
