-- Phase 1 ONLY. Not registered with the production migration manifest.
-- Apply only to a disposable local database, never the storefront database.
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
-- A future deployment must use a separate queue role, not the business DB owner.
-- Audit and consent roles need INSERT/SELECT only (no UPDATE/DELETE).
