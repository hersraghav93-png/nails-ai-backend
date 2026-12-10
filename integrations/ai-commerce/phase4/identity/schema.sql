-- Isolated local customer gateway sessions; not a production migration.
CREATE TABLE nbd_ai.customer_sessions (
  id uuid PRIMARY KEY,
  token_digest text NOT NULL UNIQUE,
  customer_id uuid REFERENCES users(id),
  firebase_uid_digest text,
  kind text NOT NULL CHECK(kind IN ('guest','customer')),
  support_consent boolean NOT NULL DEFAULT false,
  tracking_consent boolean NOT NULL DEFAULT false,
  marketing_consent boolean NOT NULL DEFAULT false,
  followup_consent boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK((kind='customer')=(customer_id IS NOT NULL AND firebase_uid_digest IS NOT NULL))
);
CREATE TABLE nbd_ai.customer_session_quota (
  bucket text NOT NULL,
  period timestamptz NOT NULL,
  used integer NOT NULL CHECK(used>0),
  PRIMARY KEY(bucket,period)
);
