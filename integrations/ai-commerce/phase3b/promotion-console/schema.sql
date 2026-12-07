-- Additive local test schema only. Deliberately absent from production manifests.
CREATE SCHEMA nbd_promotion_console;
CREATE TABLE nbd_promotion_console.receipts (
  actor_digest text NOT NULL,
  key_digest text NOT NULL,
  request_digest text NOT NULL,
  result jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(actor_digest,key_digest)
);
CREATE TABLE nbd_promotion_console.audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_digest text NOT NULL,
  session_digest text NOT NULL,
  action text NOT NULL CHECK(action IN ('CREATE_INACTIVE','UPDATE_INACTIVE')),
  rule_id uuid NOT NULL REFERENCES nbd_promotions.rules(id),
  revision integer NOT NULL CHECK(revision>0),
  before_digest text,
  after_digest text NOT NULL,
  event_digest text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(rule_id,revision)
);
