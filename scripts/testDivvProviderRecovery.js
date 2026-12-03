"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");

require("dotenv").config = () => ({ parsed: {} });
process.env.GEMINI_API_KEY = "divv-test-only";
require("../src/db/pool").query = async () => ({
  rows: [
    { sku: "TEST-1", name: "Offer Set", category_id: "casual", base_price: "899", is_available: true },
    { sku: "TEST-2", name: "Regular Set", category_id: "casual", base_price: "499", is_available: true },
    { sku: "WED-007", name: "Champagne Aura", category_id: "wedding", base_price: "1299", is_available: true, description: "Outdated description" },
  ],
});
require("../src/services/bookingService").listAvailableServices = async () => [];

const { initAiService, generateChatReply, DivvUnavailableError, classifyProviderFailure } = require("../src/services/aiService");
test('provider diagnostics classify expired/restricted credentials without returning URLs or secrets',()=>{
  assert.equal(classifyProviderFailure({status:400,message:'API key expired. key=synthetic-secret'}),'PROVIDER_KEY_EXPIRED');
  assert.equal(classifyProviderFailure({status:400,message:'API key not valid. https://provider.invalid?key=synthetic-secret'}),'PROVIDER_KEY_INVALID');
  assert.equal(classifyProviderFailure({status:403,message:'API_KEY_IP_ADDRESS_BLOCKED'}),'PROVIDER_KEY_RESTRICTED');
  assert.equal(classifyProviderFailure({status:400,message:'Unknown diagnostic key=synthetic-secret'}),'PROVIDER_BAD_REQUEST');
  assert.equal(classifyProviderFailure({status:400,message:'User location is not supported for the API use.'}),'PROVIDER_REGION_UNSUPPORTED');
});

test("Divv retries an upstream 503 with the same message and live pricing context", async (t) => {
  initAiService();
  const requests = [];
  t.mock.method(global, "fetch", async (_url, options) => {
    requests.push(JSON.parse(options.body));
    if (requests.length === 1) return Response.json({ error: { message: "busy" } }, { status: 503 });
    return Response.json({ candidates: [{ content: { parts: [{ text: "The Offer Set is ₹599." }] } }] });
  });
  const reply = await generateChatReply("Do that set and Champagne Aura have an offer?", {
    history: [{ role: "user", content: "I am looking at the Offer Set." }],
  });
  assert.equal(reply, "The Offer Set is ₹599.");
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[0], requests[1]);
  const system = requests[0].systemInstruction.parts[0].text;
  assert.match(system, /I am looking at the Offer Set/);
  assert.match(system, /"regularINR":899,"currentINR":599,"offer":"Festive Offer/);
  assert.match(system, /"regularINR":499,"currentINR":499,"offer":null/);
  assert.match(system, /L \(17, 13, 14, 12, 10 mm\)/);
  assert.match(system, /24 adhesive tabs, a cuticle pusher/);
  assert.match(system, /follow that adhesive's directions and never pull or pry/);
  assert.match(system, /"appointmentSchedule":\{"timeZone":"Asia\/Kolkata","openWeekdays":\[2,3,4,5,6,0\],"opensAt":"12:00","closesAt":"18:00","minNoticeDays":2,"maxAdvanceDays":60/);
  assert.match(system, /"name":"Champagne Aura","category":"wedding","description":"Pale blue and white/);
  assert.match(system, /enter millimetre widths in the five sizing fields/);
  assert.doesNotMatch(system, /Outdated description/);
  assert.doesNotMatch(system, /Warm champagne chrome fade/);
});

test("Divv stops after three transient failures and surfaces unavailability", async (t) => {
  const fetchMock = t.mock.method(global, "fetch", async () =>
    Response.json({ error: { message: "busy" } }, { status: 503 }));
  await assert.rejects(generateChatReply("How do I measure my nails?"), DivvUnavailableError);
  assert.equal(fetchMock.mock.callCount(), 3);
});

test("Divv avoids provider retries on quota errors and rejects an empty provider reply", async (t) => {
  const fetchMock = t.mock.method(global, "fetch", async () =>
    Response.json({ error: { message: "quota" } }, { status: 429 }));
  await assert.rejects(generateChatReply("Show me almond sets."), DivvUnavailableError);
  assert.equal(fetchMock.mock.callCount(), 1);
  fetchMock.mock.mockImplementation(async () => Response.json({
    candidates: [{ content: { parts: [{ text: " " }] } }],
  }));
  await assert.rejects(generateChatReply("Show me almond sets."), DivvUnavailableError);
  assert.equal(fetchMock.mock.callCount(), 2);
});
