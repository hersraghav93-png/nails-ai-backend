-- Additive, isolated backend-authoritative lifecycle state.
CREATE TABLE nbd_ai.saved_products (
  id uuid PRIMARY KEY,
  customer_id uuid NOT NULL REFERENCES users(id),
  product_id uuid NOT NULL REFERENCES products(id),
  saved boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(customer_id,product_id)
);
CREATE TABLE nbd_ai.requested_followups (
  id uuid PRIMARY KEY,
  customer_id uuid NOT NULL REFERENCES users(id),
  request_key text NOT NULL,
  kind text NOT NULL CHECK(kind IN ('sizing','custom_design','booking','order_help','other')),
  state text NOT NULL DEFAULT 'requested' CHECK(state IN ('requested','withdrawn','completed')),
  expires_at timestamptz NOT NULL,
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(customer_id,request_key)
);
CREATE TABLE nbd_ai.customer_takeovers (
  customer_id uuid PRIMARY KEY REFERENCES users(id),
  paused boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);
