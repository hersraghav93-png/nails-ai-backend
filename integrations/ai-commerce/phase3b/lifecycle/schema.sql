-- Additive, local fixture/test database only; never a production migration.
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
