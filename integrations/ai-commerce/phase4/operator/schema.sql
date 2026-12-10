-- Isolated disposable local operator attribution; not a production migration.
CREATE SCHEMA nbd_operator4;
CREATE TABLE nbd_operator4.audit (
 id uuid PRIMARY KEY,actor_digest text NOT NULL,action text NOT NULL,target_digest text,
 status text NOT NULL DEFAULT 'started' CHECK(status IN ('started','complete','failed')),
 created_at timestamptz NOT NULL DEFAULT now(),completed_at timestamptz
);
