-- Isolated staging review of website drafts; never creates a provider outbox.
CREATE TABLE nbd_operator4.core_reviews (
 event_id text PRIMARY KEY REFERENCES nbd_ai.inbox(id),
 digest text NOT NULL,conversation_version integer NOT NULL,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved')),
 created_at timestamptz NOT NULL DEFAULT now(),approved_at timestamptz
);
