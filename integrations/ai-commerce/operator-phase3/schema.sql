-- Additive LOCAL TEST schema only. Not a production migration.
CREATE TABLE IF NOT EXISTS nbd_ai.operator_reviews (
  event_id text PRIMARY KEY REFERENCES nbd_ai.inbox(id),
  conversation_id text NOT NULL REFERENCES nbd_ai.conversations(id),
  conversation_version integer NOT NULL,
  digest text NOT NULL CHECK(digest ~ '^[a-f0-9]{64}$'),
  intent text NOT NULL,
  language text NOT NULL CHECK(language IN ('en','hi','hinglish')),
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','suppressed')),
  outbox_id uuid UNIQUE REFERENCES nbd_ai.outbox(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  approved_at timestamptz
);
CREATE TABLE IF NOT EXISTS nbd_ai.test_send_approvals (
  nonce text PRIMARY KEY CHECK(nonce ~ '^[a-f0-9]{64}$'),
  outbox_id uuid NOT NULL UNIQUE REFERENCES nbd_ai.outbox(id),
  approval_digest text NOT NULL CHECK(approval_digest ~ '^[a-f0-9]{64}$'),
  consumed_at timestamptz NOT NULL DEFAULT now()
);
