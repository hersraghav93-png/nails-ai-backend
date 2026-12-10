-- Explicitly approved additive release migration. Never auto-applied at startup.
-- Requires existing owning business schema through checkout migration 009.

-- Source: schema.sql
CREATE SCHEMA nbd_ai;

CREATE TABLE nbd_ai.conversations (
  id text PRIMARY KEY CHECK (id ~ '^[a-f0-9]{64}$'),
  channel text NOT NULL CHECK (channel IN ('whatsapp','instagram','messenger','website')),
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active','human','blocked')),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  support_consent boolean NOT NULL DEFAULT false,
  marketing_consent boolean NOT NULL DEFAULT false CHECK (marketing_consent = false),
  last_customer_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE nbd_ai.inbox (
  sequence bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  id text PRIMARY KEY CHECK (id ~ '^[a-f0-9]{64}$'),
  conversation_id text NOT NULL REFERENCES nbd_ai.conversations(id),
  kind text NOT NULL CHECK (kind IN ('text','unsupported','stop','human')),
  ciphertext text,
  provider_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','done','dead')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  available_at timestamptz NOT NULL DEFAULT now(),
  lease_id uuid,
  lease_until timestamptz,
  expires_at timestamptz NOT NULL DEFAULT now() + interval '7 days',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX inbox_work ON nbd_ai.inbox(available_at, sequence) WHERE status IN ('pending','processing');
CREATE UNIQUE INDEX one_worker_per_conversation ON nbd_ai.inbox(conversation_id) WHERE status = 'processing';
CREATE TABLE nbd_ai.drafts (
  event_id text PRIMARY KEY REFERENCES nbd_ai.inbox(id),
  conversation_id text NOT NULL REFERENCES nbd_ai.conversations(id),
  ciphertext text NOT NULL,
  status text NOT NULL DEFAULT 'review' CHECK (status = 'review'),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE nbd_ai.consent_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conversation_id text NOT NULL REFERENCES nbd_ai.conversations(id),
  purpose text NOT NULL CHECK (purpose IN ('support','marketing')),
  granted boolean NOT NULL,
  evidence_digest text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (purpose <> 'marketing' OR granted = false)
);
CREATE TABLE nbd_ai.quota (
  bucket text NOT NULL,
  period timestamptz NOT NULL,
  used integer NOT NULL CHECK (used > 0),
  PRIMARY KEY (bucket, period)
);
CREATE TABLE nbd_ai.audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conversation_id text,
  event_id text,
  code text NOT NULL CHECK (code ~ '^[A-Z_]{1,64}$'),
  actor text NOT NULL CHECK (actor IN ('ingress','worker','operator','tool')),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Source: phase2.sql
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

-- Source: operator-phase3/schema.sql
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

-- Source: divv2/schema.sql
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

-- Source: promotions.sql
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

-- Source: phase3b/lifecycle/schema.sql
CREATE TABLE nbd_ai.lifecycle_controls (
  id boolean PRIMARY KEY DEFAULT true CHECK(id),
  killed boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1
);
INSERT INTO nbd_ai.lifecycle_controls(id) VALUES(true);
CREATE TABLE nbd_ai.lifecycle_jobs (
  id uuid PRIMARY KEY,
  dedupe_key text NOT NULL UNIQUE,
  subject_id text NOT NULL REFERENCES nbd_ai.website_subjects(id),
  event_id text REFERENCES nbd_ai.website_events(id),
  consent_version integer NOT NULL,
  kind text NOT NULL CHECK(kind IN ('abandoned_cart','saved_product','incomplete_checkout','welcome','followup','offer_review')),
  entity_digest text NOT NULL,
  ciphertext text,
  status text NOT NULL DEFAULT 'scheduled' CHECK(status IN ('scheduled','processing','review','suppressed','dead')),
  reason text NOT NULL DEFAULT 'REVIEW_ONLY_SCHEDULED',
  available_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  lease_id uuid,
  lease_until timestamptz,
  attempts integer NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 3),
  review_ciphertext text,
  review_digest text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK((status='processing')=(lease_id IS NOT NULL AND lease_until IS NOT NULL)),
  CHECK((status='review')=(review_ciphertext IS NOT NULL AND review_digest IS NOT NULL))
);
CREATE TABLE nbd_ai.lifecycle_frequency (
  subject_id text PRIMARY KEY REFERENCES nbd_ai.website_subjects(id),
  last_review_at timestamptz NOT NULL
);
CREATE INDEX lifecycle_due ON nbd_ai.lifecycle_jobs(status,available_at,lease_until);
CREATE INDEX lifecycle_subject ON nbd_ai.lifecycle_jobs(subject_id,created_at DESC);

-- Source: phase3b/promotion-console/schema.sql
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

-- Source: phase4/identity/schema.sql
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

-- Source: phase4/lifecycle/schema.sql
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

-- Source: phase4/operator/schema.sql
CREATE SCHEMA nbd_operator4;
CREATE TABLE nbd_operator4.audit (
 id uuid PRIMARY KEY,actor_digest text NOT NULL,action text NOT NULL,target_digest text,
 status text NOT NULL DEFAULT 'started' CHECK(status IN ('started','complete','failed')),
 created_at timestamptz NOT NULL DEFAULT now(),completed_at timestamptz
);

-- Source: phase4/review.sql
CREATE TABLE nbd_operator4.core_reviews (
 event_id text PRIMARY KEY REFERENCES nbd_ai.inbox(id),
 digest text NOT NULL,conversation_version integer NOT NULL,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved')),
 created_at timestamptz NOT NULL DEFAULT now(),approved_at timestamptz
);

CREATE TABLE nbd_ai.website_release_controls (
 id boolean PRIMARY KEY DEFAULT true CHECK(id),
 website_enabled boolean NOT NULL DEFAULT false,
 version integer NOT NULL DEFAULT 1
);
INSERT INTO nbd_ai.website_release_controls(id) VALUES(true);
