# Promotion decisions — all proposals remain inactive

These are choices for a later release, not current offers. Existing production prices and shipping are unchanged. The examples use an illustrative ₹599 item price (also used by the isolated catalogue fixture). They exclude delivery, payment adjustments and costs of goods; no profit margin is inferred.

| Proposed configuration | Items before discount | Discount | Items after discount |
|---|---:|---:|---:|
| One ₹599 set, 10% | ₹599.00 | ₹59.90 | ₹539.10 |
| One ₹599 set, 15% | ₹599.00 | ₹89.85 | ₹509.15 |
| Three ₹599 sets, 10% | ₹1,797.00 | ₹179.70 | ₹1,617.30 |
| Three ₹599 sets, 15% | ₹1,797.00 | ₹269.55 | ₹1,527.45 |
| Three eligible ₹599 sets, one complimentary | ₹1,797.00 | ₹599.00 | ₹1,198.00 |
| Complimentary set, then 10% on the two paid sets | ₹1,797.00 | ₹718.80 | ₹1,078.20 |
| Complimentary set, then 15% on the two paid sets | ₹1,797.00 | ₹778.70 | ₹1,018.30 |

Only the following decisions are needed before activating a rule:

1. **Exact offer and audience:** code or automatic offer; 10%, 15% or another percentage; first/returning/all customers; which completed-order/payment statuses establish prior purchase. Guest identity alone cannot establish first-order eligibility.
2. **Eligible products:** explicit SKUs/categories; exclusions; minimum qualifying spend/quantity. Eligibility must agree in catalogue facts, checkout, Divv and marketing.
3. **Complimentary-set selection:** cheapest eligible, most expensive eligible, or an explicit selected eligible set; one award or repeat per group of three; quantities counted per set or distinct design. For hypothetical eligible ₹599/₹699/₹899 items, a ₹599 complimentary item leaves ₹1,598; a ₹899 item leaves ₹1,298. These hypothetical prices are not price changes.
4. **Stacking:** exclusive or explicitly compatible groups; which rule is first; whether the percentage includes complimentary units. The table demonstrates the effect of discounting only the paid remainder. No default stacking policy is activated.
5. **Shipping:** whether an offer affects delivery at all, and the underlying authoritative delivery policy. The present checkout stores a numeric zero placeholder while the storefront says delivery is confirmed separately before payment. This is not an approved free-shipping policy.
6. **Limits and dates:** start/end in a named time zone, total/per-customer redemption limits, code case convention, rounding, cancellation/refund restoration policy and any maximum discount.
7. **Customer terms:** concise visible terms matching the configured rule and explicit owner approval of that exact revision.

The inactive console can prepare proposals. A proposal or simulator activation is never approval to publish a promotion. Do not seed demonstration offers into production.
