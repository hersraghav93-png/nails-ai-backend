# Inactive offer proposals and shipping

These are the owner's requested review configurations, not active business offers. `PROPOSED-OFFERS.json` intentionally leaves dates, limits, history treatment, product scope, coupon requirements and complimentary grouping/repeat decisions unresolved. It is not inserted by migration and cannot be executed as a rule.

| Review capability | Three ₹599 eligible sets before discount | Items after fixture calculation | Saving |
|---|---:|---:|---:|
| 10% verified first purchase | ₹1,797.00 | ₹1,617.30 | ₹179.70 |
| 15% qualifying returning customer | ₹1,797.00 | ₹1,527.45 | ₹269.55 |
| Buy 2 Get 1, lowest-priced eligible unit complimentary | ₹1,797.00 | ₹1,198.00 | ₹599.00 |

The test fixtures explicitly use a two-hour validity window, 100 total uses, one/customer, all public products, non-cancelled order history, current effective prices and no coupon. The complimentary example uses one award across eligible products. Those choices are test inputs only. All rules were returned to inactive and the disposable database was removed. `OFFER-FIXTURE-EVIDENCE.json` records exact test-window terms and authoritative totals. Existing product rows are compared before/after, with no price changes.

Proposed customer copy, to be completed before publication:

- **First purchase:** “10% off eligible items on your verified first purchase. Cannot be combined with another promotion. Delivery excluded.” Add approved product list, code requirement, validity, redemption limits and first-purchase history definition.
- **Returning customers:** “15% off eligible items for qualifying returning customers. Cannot be combined with another promotion. Delivery excluded.” Add the approved historical qualification, product list, code requirement, validity and caps.
- **Complimentary set:** “Buy 2 eligible sets and receive the lowest-priced eligible set complimentary. Cannot be combined with another promotion. Delivery excluded.” Add approved product scope, grouping, repetition, validity and caps.

The shipping discrepancy remains deliberate and unresolved: the existing storefront describes an **items total excluding delivery**, with delivery charge/timing confirmed before payment. Existing checkout stores numeric `shipping_fee=0` and records the items amount. Zero is an accounting placeholder, not a confirmed free-delivery offer or final payable total. The AI, fixtures and candidate keep final delivery/payable amounts unconfirmed; no fee was introduced or removed.

The deployable website candidate leaves existing cart/checkout pricing unchanged and exposes inactive proposal management only. The existing transactional promotion checkout implementation remains available in isolated fixtures, with no production activation endpoint. It is not silently substituted into production checkout. Exact commercial approval and separate rollout acceptance would be required before any promotion becomes applicable there.
