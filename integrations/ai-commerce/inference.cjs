"use strict";

const { fault } = require("./config.cjs");
const { validateAction, ground } = require("./actions.cjs");
const { runSandbox } = require("./runtime/supervisor.cjs");
const { liveProvider } = require("./budget.cjs");

async function infer({ token, message, model, budget, broker, provider, deniedPaths = [] }) {
  if (typeof message !== "string" || message.length > 4000) throw fault("INVALID_MESSAGE");
  if (!provider) liveProvider(); // Not an environment flag. No credential lookup or network fallback.
  if (process.env.NODE_ENV !== "test" || provider.simulated !== true) throw fault("LIVE_INFERENCE_NOT_APPROVED", 403);
  let reservation;
  try {
    const runtime = await runSandbox({ mode: "inference", model, message }, { deniedPaths,
      onProviderRequest: async request => {
        reservation = await budget.reserve(token, request);
        let response;
        let timer;
        try { response = await Promise.race([
          provider.complete(request, { reservationId: reservation.id, signal: AbortSignal.timeout(15000) }),
          new Promise((resolve, reject) => { timer = setTimeout(() => reject(fault("PROVIDER_TIMEOUT", 503)), 15000); }),
        ]); }
        catch { await budget.unknown(reservation); throw fault("INFERENCE_OUTCOME_UNKNOWN", 503); }
        finally { clearTimeout(timer); }
        if (!response || response.model !== model || !Array.isArray(response.choices) || response.choices.length !== 1 ||
            response.choices[0].finish_reason !== "stop" || typeof response.choices[0].message?.content !== "string" ||
            response.choices[0].message?.tool_calls?.length || response.choices[0].message?.function_call ||
            Buffer.byteLength(response.choices[0].message.content) > 4096) {
          await budget.unknown(reservation); throw fault("PROVIDER_RESPONSE_REJECTED", 503);
        }
        const settled = await budget.settle(reservation, response.usage);
        if (settled.status !== "settled") throw fault("INFERENCE_USAGE_UNKNOWN", 503);
        await budget.postflight(token);
        return response;
      } });
    if (!runtime.inventory || runtime.requests !== 1) throw fault("HERMES_RUNTIME_NOT_VERIFIED", 503);
    const action = validateAction(runtime.action);
    const response = await ground(action, broker, token);
    return { action, response, runtime: { isolation: runtime.isolation, inventory: runtime.inventory, revision: runtime.runtime.revision }, reservationId: reservation.id, simulated: true };
  } catch (e) {
    if (reservation) await budget.unknown(reservation); // Already-settled rows are unchanged.
    throw e;
  }
}
module.exports = { infer };
