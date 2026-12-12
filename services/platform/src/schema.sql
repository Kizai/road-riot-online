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
