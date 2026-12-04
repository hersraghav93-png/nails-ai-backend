-- Additive local/test schema only. Deliberately excluded from the production migration manifest.
CREATE TABLE nbd_ai.controls (
  id boolean PRIMARY KEY DEFAULT true CHECK(id),
  inference_killed boolean NOT NULL DEFAULT true,
  outbound_killed boolean NOT NULL DEFAULT true,
  marketing_killed boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1
);
INSERT INTO nbd_ai.controls(id) VALUES(true);
CREATE TABLE nbd_ai.budget_days (
  day date PRIMARY KEY,
  held_micro_usd bigint NOT NULL DEFAULT 0 CHECK(held_micro_usd>=0),
  calls integer NOT NULL DEFAULT 0 CHECK(calls>=0)
);
CREATE TABLE nbd_ai.budget_reservations (
  id uuid PRIMARY KEY,
  conversation_id text NOT NULL REFERENCES nbd_ai.conversations(id),
  event_id text NOT NULL REFERENCES nbd_ai.inbox(id),
  day date NOT NULL REFERENCES nbd_ai.budget_days(day),
  request_digest text NOT NULL,
  pricing_digest text NOT NULL,
  model text NOT NULL,
  reserved_micro_usd bigint NOT NULL CHECK(reserved_micro_usd>=0),
  actual_micro_usd bigint CHECK(actual_micro_usd>=0),
  status text NOT NULL DEFAULT 'reserved' CHECK(status IN ('reserved','settled','unknown','rejected','violation')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(event_id)
);
CREATE TABLE nbd_ai.routes (
  conversation_id text PRIMARY KEY REFERENCES nbd_ai.conversations(id),
  channel text NOT NULL CHECK(channel IN ('whatsapp','instagram','messenger','website')),
  account_digest text NOT NULL,
  ciphertext text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE nbd_ai.outbox (
  id uuid PRIMARY KEY,
  conversation_id text REFERENCES nbd_ai.conversations(id),
  conversation_version integer,
  route_version integer,
  channel text NOT NULL CHECK(channel IN ('whatsapp','instagram','messenger','website','email')),
  purpose text NOT NULL CHECK(purpose IN ('support','marketing','permission_request')),
  recipient_digest text NOT NULL,
  dedupe_key text NOT NULL UNIQUE,
  ciphertext text NOT NULL,
  status text NOT NULL DEFAULT 'review' CHECK(status IN ('review','dispatching','accepted','delivered','read','failed','unknown','suppressed','previewed')),
  approved boolean NOT NULL DEFAULT false,
  attempts integer NOT NULL DEFAULT 0,
  lease_until timestamptz,
  provider_id text,
  provider_accepted_at timestamptz,
  available_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now()+interval '24 hours',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(channel,provider_id)
);
CREATE TABLE nbd_ai.delivery_events (
  id text PRIMARY KEY,
  outbox_id uuid REFERENCES nbd_ai.outbox(id),
  type text NOT NULL,
  provider_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE nbd_ai.website_subjects (
  id text PRIMARY KEY,
  identity_digest text NOT NULL UNIQUE,
  ciphertext text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  tracking_consent boolean NOT NULL DEFAULT false,
  marketing_consent boolean NOT NULL DEFAULT false,
  followup_consent boolean NOT NULL DEFAULT false,
  consent_at timestamptz,
  last_marketing_at timestamptz
);
CREATE TABLE nbd_ai.website_consents (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  subject_id text NOT NULL REFERENCES nbd_ai.website_subjects(id),
  purpose text NOT NULL CHECK(purpose IN ('tracking','marketing','followup')),
  granted boolean NOT NULL,
  evidence_digest text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE nbd_ai.website_events (
  id text PRIMARY KEY,
  subject_id text NOT NULL REFERENCES nbd_ai.website_subjects(id),
  consent_version integer NOT NULL,
  type text NOT NULL CHECK(type IN ('cart_updated','product_saved','checkout_started','order_completed','customer_registered','followup_requested')),
  entity_digest text NOT NULL,
  ciphertext text NOT NULL,
  source text NOT NULL CHECK(source IN ('browser','backend')),
  erased_at timestamptz,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now()+interval '7 days'
);
CREATE TABLE nbd_ai.workflows (
  id uuid PRIMARY KEY,
  subject_id text NOT NULL REFERENCES nbd_ai.website_subjects(id),
  event_id text NOT NULL REFERENCES nbd_ai.website_events(id),
  type text NOT NULL CHECK(type IN ('abandoned_cart','saved_product','incomplete_checkout','welcome','followup')),
  entity_digest text NOT NULL,
  status text NOT NULL CHECK(status IN ('review','suppressed')),
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(subject_id,type,entity_digest)
);
CREATE TABLE nbd_ai.email_contacts (
  id text PRIMARY KEY,
  subject_id text NOT NULL REFERENCES nbd_ai.website_subjects(id),
  ciphertext text NOT NULL,
  intent_at timestamptz,
  confirmed_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  soft_bounces integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE nbd_ai.email_tokens (
  digest text PRIMARY KEY,
  contact_id text NOT NULL REFERENCES nbd_ai.email_contacts(id),
  kind text NOT NULL CHECK(kind IN ('confirm','unsubscribe')),
  contact_version integer NOT NULL,
  expires_at timestamptz,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE nbd_ai.email_suppressions (
  contact_id text PRIMARY KEY REFERENCES nbd_ai.email_contacts(id),
  reason text NOT NULL CHECK(reason IN ('unsubscribe','hard_bounce','complaint','soft_bounce','provider_suppressed','manual')),
  permanent boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX phase2_outbox_work ON nbd_ai.outbox(status,available_at);
CREATE INDEX phase2_events_subject ON nbd_ai.website_events(subject_id,occurred_at DESC);
