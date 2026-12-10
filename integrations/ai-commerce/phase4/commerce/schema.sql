-- Verified disposable fixture only; never a production migration.
CREATE SCHEMA nbd_commerce4;
CREATE TABLE nbd_commerce4.attempts (
 actor_digest text NOT NULL, key_digest text NOT NULL, request_digest text NOT NULL,
 mode text NOT NULL CHECK(mode IN ('existing_backend','isolated_promotions')),
 order_id uuid REFERENCES orders(id),created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(actor_digest,key_digest)
);
