import assert from "node:assert/strict";
import test from "node:test";

import { createMargins, normalizeOpenAiUsage } from "../dist/index.js";

function okIngestResponse() {
  return new Response(
    JSON.stringify({
      accepted: 1,
      rejected: 0,
      results: [{ eventId: "evt_123", index: 0, status: "inserted" }],
    }),
    {
      headers: { "Content-Type": "application/json" },
      status: 200,
    },
  );
}

test("normalizes current OpenAI Responses usage fields", () => {
  assert.deepEqual(
    normalizeOpenAiUsage({
      input_tokens: 100,
      input_tokens_details: { cached_tokens: 40 },
      output_tokens: 25,
      output_tokens_details: { reasoning_tokens: 7 },
      total_tokens: 125,
    }),
    {
      cachedTokens: 40,
      inputTokens: 100,
      outputTokens: 25,
      reasoningTokens: 7,
      totalTokens: 125,
      uncachedInputTokens: 60,
    },
  );
});

test("normalizes missing OpenAI usage to zeroes", () => {
  assert.deepEqual(normalizeOpenAiUsage(null), {
    cachedTokens: 0,
    inputTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
    totalTokens: 0,
    uncachedInputTokens: 0,
  });
});

test("captureUsage strips unknown fields and sensitive metadata before sending", async () => {
  const requests = [];
  const margins = createMargins({
    endpoint: "https://example.test/api/v1/usage/events",
    fetch: async (_url, init) => {
      requests.push(init);
      return okIngestResponse();
    },
    writeKey: "sm_live_test",
  });

  await margins.captureUsage({
    provider: "openai",
    prompt: "do not send this",
    metadata: {
      prompt: "do not send this either",
      region: "eu",
    },
    model: "gpt-5.4-mini",
    usage: {
      input_tokens: 10,
      input_tokens_details: { cached_tokens: 2 },
      output_tokens: 4,
      output_tokens_details: { reasoning_tokens: 1 },
      total_tokens: 14,
    },
  });
  await margins.flush();

  const payloadText = requests[0].body;
  const payload = JSON.parse(payloadText);
  const event = payload.events[0];

  assert.equal(event.prompt, undefined);
  assert.equal(event.metadata.prompt, undefined);
  assert.equal(event.metadata.region, "eu");
  assert.equal(payloadText.includes("do not send"), false);
  assert.match(event.idempotencyKey, /.+/);
});

test("track is an ergonomic alias for captureUsage", async () => {
  const requests = [];
  const margins = createMargins({
    endpoint: "https://example.test/api/v1/usage/events",
    fetch: async (_url, init) => {
      requests.push(init);
      return okIngestResponse();
    },
    writeKey: "sm_live_test",
  });

  await margins.track({
    cost: { amount: 0.0042, source: "manual_override" },
    externalCustomerId: "user_123",
    feature: "generate_blog_post",
    model: "gpt-5.4-mini",
    provider: "openai",
  });
  await margins.flush();

  const event = JSON.parse(requests[0].body).events[0];

  assert.equal(event.externalCustomerId, "user_123");
  assert.equal(event.feature, "generate_blog_post");
  assert.equal(event.cost.amount, 0.0042);
});

test("trackBatch sends sanitized events immediately", async () => {
  const requests = [];
  const margins = createMargins({
    endpoint: "https://example.test/api/v1/usage/events",
    fetch: async (_url, init) => {
      requests.push(init);
      return okIngestResponse();
    },
    writeKey: "sm_live_test",
  });

  await margins.trackBatch({
    events: [
      {
        metadata: { route: "api_generate" },
        model: "gpt-5.4-mini",
        provider: "openai",
        units: [{ quantity: 1, unitName: "request", unitType: "request" }],
      },
      {
        model: "claude-sonnet-4-5",
        provider: "anthropic",
        status: "success",
      },
    ],
  });

  const payload = JSON.parse(requests[0].body);

  assert.equal(payload.events.length, 2);
  assert.equal(payload.events[0].metadata.route, "api_generate");
  assert.equal(payload.events[1].provider, "anthropic");
});

test("openai.track sends only metering fields from the response", async () => {
  const requests = [];
  const margins = createMargins({
    batchSize: 1,
    endpoint: "https://example.test/api/v1/usage/events",
    fetch: async (_url, init) => {
      requests.push(init);
      return okIngestResponse();
    },
    writeKey: "sm_live_test",
  });

  const response = await margins.openai.track(
    async () => ({
      _request_id: "req_123",
      id: "resp_123",
      model: "gpt-5.4-mini",
      output: [{ content: "private output" }],
      usage: {
        input_tokens: 22,
        input_tokens_details: { cached_tokens: 8 },
        output_tokens: 6,
        output_tokens_details: { reasoning_tokens: 2 },
        total_tokens: 28,
      },
    }),
    {
      externalCustomerId: "cus_external",
      promptType: "support_reply",
    },
  );

  assert.equal(response.id, "resp_123");

  const payloadText = requests[0].body;
  const event = JSON.parse(payloadText).events[0];

  assert.equal(event.provider, "openai");
  assert.equal(event.providerRequestId, "req_123");
  assert.equal(event.providerResponseId, "resp_123");
  assert.equal(event.externalCustomerId, "cus_external");
  assert.equal(event.usage.input_tokens, 22);
  assert.equal(event.output, undefined);
  assert.equal(payloadText.includes("private output"), false);
});

test("openai.track records failed calls without the error message payload", async () => {
  const requests = [];
  const margins = createMargins({
    batchSize: 1,
    endpoint: "https://example.test/api/v1/usage/events",
    fetch: async (_url, init) => {
      requests.push(init);
      return okIngestResponse();
    },
    writeKey: "sm_live_test",
  });

  await assert.rejects(
    margins.openai.track(async () => {
      throw new TypeError("secret provider body");
    }),
    TypeError,
  );

  const payloadText = requests[0].body;
  const event = JSON.parse(payloadText).events[0];

  assert.equal(event.status, "error");
  assert.equal(event.metadata.error_type, "TypeError");
  assert.equal(payloadText.includes("secret provider body"), false);
});
