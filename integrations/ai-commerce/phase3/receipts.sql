-- Supervised local test only; never part of production migration manifest.
CREATE TABLE IF NOT EXISTS nbd_ai.pending_receipts (
 id text PRIMARY KEY, ciphertext text NOT NULL, state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','matched')),
 created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL DEFAULT now()+interval '7 days', matched_at timestamptz
);
CREATE INDEX IF NOT EXISTS pending_receipts_work ON nbd_ai.pending_receipts(created_at) WHERE state='pending';
