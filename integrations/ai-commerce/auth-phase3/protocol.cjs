'use strict';
// Offline protocol preparation only. No fetch, browser launch, listener, token
// persistence, refresh or inference transport exists in this module.
const crypto = require('node:crypto');

const ISSUER = 'https://auth.openai.com';
const RESOURCE = 'https://api.openai.com/v1';
const SCOPES = Object.freeze(['openid', 'profile', 'email', 'offline_access', 'resource.invoke', 'chatgpt.tokens.use.direct']);
const fail = code => { throw new Error(code); };
const random = () => crypto.randomBytes(32).toString('base64url');
const pkce = verifier => crypto.createHash('sha256').update(verifier).digest('base64url');
const issuedClient = id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,256}$/.test(id) && id !== 'dynamic_agent_client';

function assessReadiness(evidence = {}) {
  const blockers = [];
  if (evidence.workloadEligibilityVerified !== true) blockers.push('NBD_WORKLOAD_ELIGIBILITY_UNVERIFIED');
  if (evidence.independentCredentialBoundaryVerified !== true) blockers.push('INDEPENDENT_CREDENTIAL_BOUNDARY_REQUIRED');
  // Same-plan SIWC usage necessarily reduces the shared Work/Codex allowance.
  if (evidence.entitlementPool !== 'separate_already_authorized' && evidence.preserveNormalCodexAllowance !== false)
    blockers.push('SAME_PLAN_USAGE_CANNOT_PRESERVE_CODEX_ALLOWANCE');
  if (evidence.ownerAuthorizedBoundedTest !== true) blockers.push('SPECIFIC_OWNER_AUTHORIZATION_REQUIRED');
  if (evidence.creditsDisabledConfirmed !== true || evidence.autoPurchaseDisabledConfirmed !== true)
    blockers.push('CREDIT_AND_AUTO_PURCHASE_OFF_REQUIRED');
  if (!(Number.isInteger(evidence.appWeeklyPercent) && evidence.appWeeklyPercent > 0 && evidence.appWeeklyPercent < 100))
    blockers.push('PROVIDER_APP_LIMIT_REQUIRED');
  if (evidence.hardUsageControlVerified !== true) blockers.push('HARD_USAGE_CONTROL_UNVERIFIED');
  return Object.freeze({ ready: blockers.length === 0, blockers: Object.freeze(blockers),
    liveTransportImplemented: false, usageSettings: 'https://chatgpt.com/settings/usage' });
}

function createOfflineAttempt({ port, hostId, clientId, subject, now = Date.now() }) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) fail('INVALID_LOOPBACK_PORT');
  if (!/^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(hostId || '')) fail('STABLE_OPAQUE_HOST_REQUIRED');
  if (clientId !== undefined && (!issuedClient(clientId) || !subject)) fail('INVALID_SAVED_REGISTRATION');
  const attempt = { redirectUri: `http://127.0.0.1:${port}/auth/callback`, hostId, clientId,
    subject, state: random(), nonce: random(), verifier: random(), createdAt: now, used: false };
  // Deliberately no URL returned or logged automatically; values remain in memory.
  return attempt;
}

function authorizationUrl(attempt) {
  const u = new URL(`${ISSUER}/api/accounts/authorize`);
  const values = { client_id: attempt.clientId || 'dynamic_agent_client', ext_agent_host_id: attempt.hostId,
    response_type: 'code', redirect_uri: attempt.redirectUri, scope: SCOPES.join(' '), resource: RESOURCE,
    state: attempt.state, nonce: attempt.nonce, code_challenge_method: 'S256', code_challenge: pkce(attempt.verifier) };
  if (!attempt.clientId) values.agent_name_hint = 'NBD AI Commerce';
  for (const [k, v] of Object.entries(values)) u.searchParams.set(k, v);
  return u;
}

function same(a, b) {
  const x = Buffer.from(a || ''), y = Buffer.from(b || '');
  return x.length > 0 && x.length === y.length && crypto.timingSafeEqual(x, y);
}

function acceptOfflineCallback(attempt, target, { method = 'GET', now = Date.now() } = {}) {
  if (attempt.used) fail('AUTHORIZATION_ATTEMPT_CONSUMED');
  if (now < attempt.createdAt || now - attempt.createdAt > 300000) fail('AUTHORIZATION_ATTEMPT_EXPIRED');
  if (method !== 'GET') fail('CALLBACK_METHOD_REJECTED');
  let u;
  try { u = new URL(target); } catch { fail('CALLBACK_URI_REJECTED'); }
  const expected = new URL(attempt.redirectUri);
  if (u.origin !== expected.origin || u.pathname !== expected.pathname || u.hash || u.username || u.password) fail('CALLBACK_URI_REJECTED');
  for (const key of ['state', 'code', 'client_id', 'error'])
    if (u.searchParams.getAll(key).length > 1) fail('DUPLICATE_CALLBACK_PARAMETER');
  if (!same(u.searchParams.get('state'), attempt.state)) fail('CALLBACK_STATE_REJECTED');
  attempt.used = true; // A matched callback is one-shot, including errors/denials.
  if (u.searchParams.has('error')) fail('OWNER_AUTHORIZATION_DENIED');
  const code = u.searchParams.get('code');
  const returned = u.searchParams.get('client_id');
  const clientId = attempt.clientId || returned;
  if (!code || code.length > 4096 || !issuedClient(clientId)) fail('CALLBACK_REGISTRATION_INCOMPLETE');
  if (attempt.clientId && returned && returned !== attempt.clientId) fail('CALLBACK_CLIENT_CHANGED');
  attempt.issuedClientId = clientId;
  // No exchange is performed. A future owner-authorized controller would send
  // this form to the fixed token endpoint, with retries disabled and no logs.
  return { endpoint: `${ISSUER}/api/accounts/oauth/token`, clientId,
    form: new URLSearchParams({ grant_type: 'authorization_code', client_id: clientId, code,
      code_verifier: attempt.verifier, redirect_uri: attempt.redirectUri, resource: RESOURCE }) };
}

function validateOfflineToken({ response, jwks, attempt, clientId, now = Date.now() }) {
  if (!attempt.used || attempt.tokenAccepted || !issuedClient(clientId) || attempt.issuedClientId !== clientId) fail('UNBOUND_TOKEN_RESPONSE');
  if (response.token_type !== 'Bearer' || !Number.isSafeInteger(response.expires_in) || response.expires_in <= 0 ||
      typeof response.access_token !== 'string' || !response.access_token ||
      typeof response.refresh_token !== 'string' || !response.refresh_token) fail('TOKEN_RESPONSE_REJECTED');
  const scopes = new Set(typeof response.scope === 'string' ? response.scope.split(/\s+/) : []);
  for (const scope of SCOPES) if (!scopes.has(scope)) fail('REQUIRED_GRANTED_SCOPE_MISSING');
  let h, p, signature, signed;
  try {
    const parts = response.id_token.split('.');
    if (parts.length !== 3) fail('INVALID_ID_TOKEN');
    h = JSON.parse(Buffer.from(parts[0], 'base64url'));
    p = JSON.parse(Buffer.from(parts[1], 'base64url'));
    signature = Buffer.from(parts[2], 'base64url'); signed = `${parts[0]}.${parts[1]}`;
  } catch { fail('INVALID_ID_TOKEN'); }
  if (h.alg !== 'RS256' || typeof h.kid !== 'string' || h.crit) fail('ID_TOKEN_ALGORITHM_REJECTED');
  const keys = (jwks.keys || []).filter(k => k.kid === h.kid && k.kty === 'RSA' &&
    (!k.alg || k.alg === 'RS256') && (!k.use || k.use === 'sig'));
  if (keys.length !== 1) fail('ID_TOKEN_SIGNING_KEY_REJECTED');
  let valid = false;
  try { valid = crypto.verify('RSA-SHA256', Buffer.from(signed), crypto.createPublicKey({ key: keys[0], format: 'jwk' }), signature); }
  catch { fail('ID_TOKEN_SIGNATURE_REJECTED'); }
  if (!valid) fail('ID_TOKEN_SIGNATURE_REJECTED');
  const seconds = Math.floor(now / 1000);
  const audience = typeof p.aud === 'string' ? [p.aud] : p.aud;
  if (p.iss !== ISSUER || !Array.isArray(audience) || !audience.includes(clientId) ||
      (audience.length > 1 && p.azp !== clientId) || (p.azp && p.azp !== clientId) ||
      !Number.isSafeInteger(p.exp) || p.exp <= seconds || !Number.isSafeInteger(p.iat) || p.iat > seconds + 30 ||
      (p.nbf !== undefined && (!Number.isSafeInteger(p.nbf) || p.nbf > seconds)) ||
      !same(p.nonce, attempt.nonce) || typeof p.sub !== 'string' || !p.sub) fail('ID_TOKEN_CLAIMS_REJECTED');
  if (attempt.subject && attempt.subject !== p.sub) fail('RETURNING_ACCOUNT_CHANGED');
  attempt.tokenAccepted = true;
  // Sanitized validated metadata only. Tokens never leave this offline validator.
  return Object.freeze({ clientId, subject: p.sub, issuer: p.iss, expiresAt: now + response.expires_in * 1000,
    scopes: Object.freeze([...scopes].sort()) });
}

function prepareOfflineResponsesRequest({ model, input, allowedModels, instructions = '' }) {
  if (!Array.isArray(allowedModels) || !allowedModels.includes(model)) fail('ACCOUNT_MODEL_NOT_VERIFIED');
  if (!Array.isArray(input) || input.length !== 1 || input[0].role !== 'user' || typeof input[0].content !== 'string' ||
      input[0].content.length > 2000 || typeof instructions !== 'string' || instructions.length > 2000) fail('BOUNDED_SYNTHETIC_INPUT_REQUIRED');
  // SIWC preview does NOT accept max_output_tokens. Thus this request is NOT
  // a provider-enforced output-token cap; it must never activate existing budgets.
  return { endpoint: `${RESOURCE}/responses`, maxRetries: 0,
    body: { model, input: [{ role: 'user', content: input[0].content }], instructions, store: false, stream: true } };
}

function acceptOfflineTerminal(events) {
  let terminal;
  for (const event of events) {
    if (terminal) fail('EVENT_AFTER_TERMINAL');
    if (['response.failed', 'response.incomplete', 'error'].includes(event.type)) fail('INFERENCE_FAILED_CLOSED');
    if (event.type === 'response.completed') terminal = event;
  }
  const usage = terminal?.response?.usage;
  if (!usage || !['input_tokens', 'output_tokens', 'total_tokens'].every(k => Number.isSafeInteger(usage[k]) && usage[k] >= 0) ||
      usage.total_tokens !== usage.input_tokens + usage.output_tokens) fail('COMPLETE_USAGE_REQUIRED');
  return Object.freeze({ inputTokens: usage.input_tokens, outputTokens: usage.output_tokens, totalTokens: usage.total_tokens });
}

module.exports = { ISSUER, RESOURCE, SCOPES, assessReadiness, createOfflineAttempt, authorizationUrl,
  acceptOfflineCallback, validateOfflineToken, prepareOfflineResponsesRequest, acceptOfflineTerminal, pkce };
