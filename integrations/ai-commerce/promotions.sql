-- Isolated Phase 3 promotion capability only. Not in the production migration manifest.
-- Does not modify/activate legacy discount_codes, prices, orders or business settings.
CREATE SCHEMA nbd_promotions;
CREATE TABLE nbd_promotions.rules (
  id uuid PRIMARY KEY,
  version integer NOT NULL DEFAULT 1 CHECK(version>0),
  active boolean NOT NULL DEFAULT false,
  coupon text UNIQUE,
  definition jsonb NOT NULL,
  approval_digest text,
  uses integer NOT NULL DEFAULT 0 CHECK(uses>=0),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK(active=false OR approval_digest IS NOT NULL)
);
CREATE TABLE nbd_promotions.checkout_receipts (
  id uuid PRIMARY KEY,
  actor_digest text NOT NULL,
  key_digest text NOT NULL,
  request_digest text NOT NULL,
  cart_id uuid NOT NULL,
  order_id uuid NOT NULL REFERENCES orders(id),
  quote jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(actor_digest,key_digest)
);
CREATE TABLE nbd_promotions.redemptions (
  id uuid PRIMARY KEY,
  rule_id uuid NOT NULL REFERENCES nbd_promotions.rules(id),
  rule_version integer NOT NULL,
  receipt_id uuid NOT NULL REFERENCES nbd_promotions.checkout_receipts(id),
  actor_digest text NOT NULL,
  amount_cents bigint NOT NULL CHECK(amount_cents>=0),
  free_units jsonb NOT NULL DEFAULT '[]',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(rule_id,receipt_id)
);
CREATE INDEX promotion_actor_redemptions ON nbd_promotions.redemptions(rule_id,actor_digest);
CREATE TABLE nbd_promotions.audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code text NOT NULL CHECK(code ~ '^[A-Z_]{1,64}$'),
  rule_id uuid,
  receipt_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
