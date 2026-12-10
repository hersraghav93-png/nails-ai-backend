-- Manual DBA step, after 010. No password or LOGIN role is created here.
DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='nbd_divv2_runtime') THEN
 CREATE ROLE nbd_divv2_runtime NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
 END IF; END $$;
GRANT USAGE ON SCHEMA public,nbd_ai,nbd_promotions,nbd_promotion_console,nbd_operator4 TO nbd_divv2_runtime;
GRANT SELECT ON users,user_roles,role_permissions,roles,permissions,products,product_categories,product_variants,product_images,carts,cart_items,orders,order_items,checkout_attempts,services TO nbd_divv2_runtime;
GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA nbd_ai,nbd_promotions,nbd_promotion_console,nbd_operator4 TO nbd_divv2_runtime;
GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA nbd_ai,nbd_promotions,nbd_promotion_console,nbd_operator4 TO nbd_divv2_runtime;
-- Bind a fresh private LOGIN principal to this NOLOGIN role separately. Verify
-- it has no elevated inherited/PUBLIC privileges before storing its URL.
-- No permissions to update users, products, orders, prices or business roles.
