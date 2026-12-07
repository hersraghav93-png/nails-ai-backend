-- Local Phase 3B preview only. Not a production migration.
CREATE TABLE IF NOT EXISTS nbd_ai.divv2_events (
  event_id text PRIMARY KEY REFERENCES nbd_ai.inbox(id),
  conversation_id text NOT NULL REFERENCES nbd_ai.conversations(id),
  admission text NOT NULL CHECK(admission IN ('local_preview','signed_provider')),
  state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','rendering','ready','paused','error')),
  lease_id uuid,
  lease_until timestamptz,
  error_code text CHECK(error_code ~ '^[A-Z_]{1,64}$'),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS nbd_ai.divv2_identity_links (
  id text PRIMARY KEY,
  left_conversation text NOT NULL REFERENCES nbd_ai.conversations(id),
  right_conversation text NOT NULL REFERENCES nbd_ai.conversations(id),
  customer_digest text NOT NULL CHECK(customer_digest ~ '^[a-f0-9]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK(left_conversation < right_conversation),
  UNIQUE(left_conversation,right_conversation)
);
CREATE TABLE IF NOT EXISTS nbd_ai.divv2_link_approvals (
  proof_digest text PRIMARY KEY,
  link_id text NOT NULL REFERENCES nbd_ai.divv2_identity_links(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
