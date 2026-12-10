-- Report-only default. No startup job or production deletion is enabled.
SELECT count(*) AS expired_message_payloads FROM nbd_ai.inbox WHERE expires_at<now() AND ciphertext IS NOT NULL;
SELECT count(*) AS stale_sessions FROM nbd_ai.customer_sessions WHERE expires_at<now()-interval '7 days';
SELECT count(*) AS stale_quota_periods FROM nbd_ai.customer_session_quota WHERE period<now()-interval '2 days';
-- After explicit retention approval, execute bounded batches in a transaction:
-- DELETE FROM nbd_ai.drafts WHERE event_id IN
-- (SELECT id FROM nbd_ai.inbox WHERE expires_at<now() ORDER BY expires_at LIMIT 1000);
-- UPDATE nbd_ai.inbox SET ciphertext=NULL WHERE id IN
-- (SELECT id FROM nbd_ai.inbox WHERE expires_at<now() AND ciphertext IS NOT NULL ORDER BY expires_at LIMIT 1000 FOR UPDATE SKIP LOCKED);
-- Preserve inbox IDs/control/audit tombstones for duplicate and consent fencing.
-- Never delete users, carts, orders, bookings, role assignments or email-auth rows.
