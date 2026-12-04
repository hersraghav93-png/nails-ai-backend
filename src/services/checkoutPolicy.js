"use strict";

function rejectUnsupportedCoupon(body) {
  if (!body || typeof body !== "object") return;
  const fields = ["coupon", "coupon_code", "couponCode", "discount_code", "discountCode"];
  if (fields.some(key => Object.hasOwn(body, key) && body[key] !== null && body[key] !== undefined && body[key] !== "")) {
    throw Object.assign(new Error("Coupon redemption is not supported. Eligible catalogue pricing is applied automatically; review the checkout total."), {
      code: "COUPON_NOT_SUPPORTED", statusCode: 422,
    });
  }
}
module.exports = { rejectUnsupportedCoupon };
