'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const p = require('./protocol.cjs');
const NOW = 1800000000000;
const HOST = 'urn:uuid:fb4303be-b108-4c5b-a254-c689ff28fd98';
const CLIENT = 'oaiapp_nbd_mock_only';
const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwks = { keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'mock-issuer-only', alg: 'RS256', use: 'sig' }] };
const attempt = options => p.createOfflineAttempt({ port: 54123, hostId: HOST, now: NOW, ...options });
const callback = (a, params = {}) => {
  const u = new URL(a.redirectUri);
  for (const [k, v] of Object.entries({ code: 'mock-code-not-a-secret', state: a.state, client_id: CLIENT, ...params }))
    if (v !== undefined) u.searchParams.set(k, v);
  return u;
};
function sign(claims = {}, key = privateKey, headers = {}) {
  const h = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'mock-issuer-only', ...headers })).toString('base64url');
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `${h}.${payload}.${crypto.sign('RSA-SHA256', Buffer.from(`${h}.${payload}`), key).toString('base64url')}`;
}
function response(a, claims = {}, overrides = {}) {
  return { token_type: 'Bearer', expires_in: 3600, access_token: 'mock-access-not-provider-issued',
    refresh_token: 'mock-refresh-not-provider-issued', scope: p.SCOPES.join(' '),
    id_token: sign({ iss: p.ISSUER, aud: CLIENT, sub: 'mock-owner', exp: NOW / 1000 + 3600,
      iat: NOW / 1000, nonce: a.nonce, ...claims }), ...overrides };
}
function validate(a, data, extra = {}) {
  return p.validateOfflineToken({ attempt: a, response: data, jwks, clientId: CLIENT, now: NOW, ...extra });
}

test('current prerequisites fail closed, including untouched Codex allowance', () => {
  const result = p.assessReadiness();
  assert.equal(result.ready, false); assert.equal(result.liveTransportImplemented, false);
  assert.ok(result.blockers.includes('NBD_WORKLOAD_ELIGIBILITY_UNVERIFIED'));
  assert.ok(result.blockers.includes('SAME_PLAN_USAGE_CANNOT_PRESERVE_CODEX_ALLOWANCE'));
  const later = p.assessReadiness({ workloadEligibilityVerified: true, independentCredentialBoundaryVerified: true,
    entitlementPool: 'same_plan', preserveNormalCodexAllowance: false, ownerAuthorizedBoundedTest: true,
    creditsDisabledConfirmed: true, autoPurchaseDisabledConfirmed: true, appWeeklyPercent: 10, hardUsageControlVerified: true });
  assert.equal(later.ready, true); assert.equal(later.liveTransportImplemented, false);
  assert.equal(p.assessReadiness({ appWeeklyPercent: 100 }).ready, false);
});

test('RFC7636 S256 vector and independently random state, nonce and verifier', () => {
  assert.equal(p.pkce('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  const a = attempt(), b = attempt();
  assert.equal(new Set([a.state, a.nonce, a.verifier, b.state, b.nonce, b.verifier]).size, 6);
});

test('new registration has NBD attribution, exact loopback, resource, inference scopes and no client secret', () => {
  const a = attempt(); const u = p.authorizationUrl(a);
  assert.equal(u.origin, p.ISSUER); assert.equal(u.pathname, '/api/accounts/authorize');
  assert.equal(u.searchParams.get('client_id'), 'dynamic_agent_client');
  assert.equal(u.searchParams.get('agent_name_hint'), 'NBD AI Commerce');
  assert.equal(u.searchParams.get('ext_agent_host_id'), HOST);
  assert.equal(u.searchParams.get('redirect_uri'), 'http://127.0.0.1:54123/auth/callback');
  assert.equal(u.searchParams.get('resource'), p.RESOURCE);
  assert.equal(u.searchParams.get('scope'), p.SCOPES.join(' '));
  assert.equal(u.searchParams.get('code_challenge'), p.pkce(a.verifier));
  assert.equal(u.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(u.searchParams.has('client_secret'), false);
  assert.throws(() => attempt({ hostId: 'owner@example.com' }), /STABLE_OPAQUE_HOST/);
  assert.throws(() => attempt({ port: 0 }), /INVALID_LOOPBACK_PORT/);
});

test('callback binds exact path, host, method, state, port, one-shot attempt and PKCE exchange', () => {
  const a = attempt();
  for (const bad of [a.redirectUri.replace('127.0.0.1', 'localhost'), a.redirectUri.replace('54123', '54124'),
    a.redirectUri.replace('/auth/callback', '/callback')])
    assert.throws(() => p.acceptOfflineCallback(a, `${bad}?state=${a.state}`, { now: NOW }), /CALLBACK_URI_REJECTED/);
  assert.throws(() => p.acceptOfflineCallback(a, callback(a, { state: 'wrong' }), { now: NOW }), /CALLBACK_STATE_REJECTED/);
  assert.throws(() => p.acceptOfflineCallback(a, callback(a), { now: NOW, method: 'POST' }), /CALLBACK_METHOD_REJECTED/);
  const duplicate = callback(a); duplicate.searchParams.append('state', a.state);
  assert.throws(() => p.acceptOfflineCallback(a, duplicate, { now: NOW }), /DUPLICATE_CALLBACK_PARAMETER/);
  const exchange = p.acceptOfflineCallback(a, callback(a), { now: NOW });
  assert.equal(exchange.form.get('client_id'), CLIENT); assert.equal(exchange.form.get('code_verifier'), a.verifier);
  assert.equal(exchange.form.get('redirect_uri'), a.redirectUri); assert.equal(exchange.form.get('resource'), p.RESOURCE);
  assert.equal(exchange.form.has('client_secret'), false);
  assert.throws(() => p.acceptOfflineCallback(a, callback(a), { now: NOW }), /ATTEMPT_CONSUMED/);
});

test('denials, missing issued ID, bootstrap ID, expired attempts and reauthorization client changes reject', () => {
  let a = attempt();
  assert.throws(() => p.acceptOfflineCallback(a, callback(a, { error: 'access_denied' }), { now: NOW }), /OWNER_AUTHORIZATION_DENIED/);
  assert.equal(a.used, true);
  for (const value of [undefined, 'dynamic_agent_client']) {
    a = attempt();
    assert.throws(() => p.acceptOfflineCallback(a, callback(a, { client_id: value }), { now: NOW }), /REGISTRATION_INCOMPLETE/);
  }
  a = attempt(); assert.throws(() => p.acceptOfflineCallback(a, callback(a), { now: NOW + 300001 }), /ATTEMPT_EXPIRED/);
  a = attempt({ clientId: CLIENT, subject: 'mock-owner' });
  assert.equal(p.authorizationUrl(a).searchParams.has('agent_name_hint'), false);
  assert.throws(() => p.acceptOfflineCallback(a, callback(a, { client_id: 'oaiapp_another' }), { now: NOW }), /CLIENT_CHANGED/);
  a = attempt({ clientId: CLIENT, subject: 'mock-owner' });
  assert.equal(p.acceptOfflineCallback(a, callback(a, { client_id: undefined }), { now: NOW }).clientId, CLIENT);
});

test('mock issuer RSA signature and token response grants validate; no token values returned', () => {
  const a = attempt(); p.acceptOfflineCallback(a, callback(a), { now: NOW });
  const data = response(a); const metadata = validate(a, data);
  assert.equal(metadata.subject, 'mock-owner'); assert.equal(metadata.clientId, CLIENT);
  assert.equal(metadata.expiresAt, NOW + 3600000);
  assert.equal(JSON.stringify(metadata).includes(data.access_token), false);
  assert.equal(JSON.stringify(metadata).includes(data.refresh_token), false);
  assert.equal(JSON.stringify(metadata).includes(data.id_token), false);
  assert.throws(() => validate(a, data), /UNBOUND_TOKEN_RESPONSE/);
});

test('mock token missing grants, bad signature, issuer/audience/nonce/expiry and account substitution fail', () => {
  const a = attempt({ clientId: CLIENT, subject: 'mock-owner' });
  p.acceptOfflineCallback(a, callback(a), { now: NOW });
  for (const claims of [{ iss: 'https://attacker.example' }, { aud: 'oaiapp_other' }, { nonce: 'other' },
    { exp: NOW / 1000 }, { iat: NOW / 1000 + 120 }, { nbf: NOW / 1000 + 1 },
    { aud: [CLIENT, 'oaiapp_other'] }, { azp: 'oaiapp_other' }])
    assert.throws(() => validate(a, response(a, claims)), /CLAIMS_REJECTED/);
  assert.throws(() => validate(a, response(a, { sub: 'different-owner' })), /RETURNING_ACCOUNT_CHANGED/);
  assert.throws(() => validate(a, response(a, {}, { scope: 'openid profile email' })), /GRANTED_SCOPE_MISSING/);
  assert.throws(() => validate(a, response(a, {}, { token_type: 'DPoP' })), /TOKEN_RESPONSE_REJECTED/);
  const data = response(a); data.id_token = data.id_token.slice(0, -10) + 'xxxxxxxxxx';
  assert.throws(() => validate(a, data), /SIGNATURE_REJECTED/);
  assert.throws(() => validate(a, response(a), { jwks: { keys: [] } }), /SIGNING_KEY_REJECTED/);
  const none = response(a); none.id_token = sign({}, privateKey, { alg: 'none' });
  assert.throws(() => validate(a, none), /ALGORITHM_REJECTED/);
});

test('Responses contract is public streaming, no storage, tool-free, and no unsupported output cap', () => {
  const r = p.prepareOfflineResponsesRequest({ model: 'mock-model', allowedModels: ['mock-model'],
    input: [{ role: 'user', content: 'Synthetic product enquiry' }], instructions: 'Return a typed action.' });
  assert.equal(r.endpoint, 'https://api.openai.com/v1/responses'); assert.equal(r.maxRetries, 0);
  assert.equal(r.body.store, false); assert.equal(r.body.stream, true);
  for (const key of ['max_output_tokens', 'tools', 'previous_response_id', 'conversation', 'background'])
    assert.equal(Object.hasOwn(r.body, key), false);
  assert.throws(() => p.prepareOfflineResponsesRequest({ model: 'mock-model', allowedModels: [], input: [] }), /MODEL_NOT_VERIFIED/);
});

test('partial deltas and usage-limit errors after streaming never become success; terminal usage required', () => {
  const delta = { type: 'response.output_text.delta', delta: 'possible draft' };
  const done = { type: 'response.completed', response: { usage: { input_tokens: 20, output_tokens: 5, total_tokens: 25 } } };
  assert.deepEqual(p.acceptOfflineTerminal([delta, done]), { inputTokens: 20, outputTokens: 5, totalTokens: 25 });
  assert.throws(() => p.acceptOfflineTerminal([delta]), /COMPLETE_USAGE_REQUIRED/);
  assert.throws(() => p.acceptOfflineTerminal([delta, { type: 'response.failed', response: { error: {
    code: 'subscription_sharing_usage_limit_exceeded' } } }]), /FAILED_CLOSED/);
  assert.throws(() => p.acceptOfflineTerminal([{ type: 'response.incomplete' }]), /FAILED_CLOSED/);
  assert.throws(() => p.acceptOfflineTerminal([done, delta]), /EVENT_AFTER_TERMINAL/);
  assert.throws(() => p.acceptOfflineTerminal([{ type: 'response.completed', response: { usage: {
    input_tokens: 20, output_tokens: 5, total_tokens: 50 } } }]), /COMPLETE_USAGE_REQUIRED/);
});
