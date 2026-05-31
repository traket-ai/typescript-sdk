const DEFAULT_ENDPOINT = "https://api.traket.ai/v1/usage/events";
const SENSITIVE_METADATA_KEY_PATTERN = /(prompt|message|messages|input|output|response|completion|content|image|file|tool|argument|arguments|api[_-]?key|authorization|password|secret|token)/i;
function positiveInteger(value, fallback) {
    return typeof value === "number" && Number.isFinite(value) && value > 0
        ? Math.round(value)
        : fallback;
}
function makeIdempotencyKey() {
    if (globalThis.crypto?.randomUUID) {
        return globalThis.crypto.randomUUID();
    }
    return `evt_${Date.now().toString(36)}_${Math.random()
        .toString(36)
        .slice(2, 12)}`;
}
function responseId(response) {
    if (!response || typeof response !== "object") {
        return null;
    }
    const id = response.id;
    return typeof id === "string" ? id : null;
}
function responseRequestId(response) {
    if (!response || typeof response !== "object") {
        return null;
    }
    const requestId = response._request_id;
    return typeof requestId === "string" ? requestId : null;
}
function responseModel(response) {
    if (!response || typeof response !== "object") {
        return null;
    }
    const model = response.model;
    return typeof model === "string" ? model : null;
}
function responseStatus(response) {
    if (!response || typeof response !== "object") {
        return "success";
    }
    const status = response.status;
    return status === "cancelled" || status === "error" || status === "timeout"
        ? status
        : "success";
}
function sanitizeMetadata(metadata) {
    if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
        return undefined;
    }
    const output = {};
    for (const [rawKey, rawValue] of Object.entries(metadata).slice(0, 24)) {
        const key = rawKey.trim();
        if (!key || SENSITIVE_METADATA_KEY_PATTERN.test(key)) {
            continue;
        }
        if (rawValue === null ||
            typeof rawValue === "string" ||
            typeof rawValue === "number" ||
            typeof rawValue === "boolean") {
            output[key.slice(0, 64)] =
                typeof rawValue === "string" ? rawValue.slice(0, 512) : rawValue;
        }
    }
    return Object.keys(output).length > 0 ? output : undefined;
}
function sanitizeOpenAiUsage(usage) {
    if (!usage) {
        return null;
    }
    return {
        input_tokens: typeof usage.input_tokens === "number" ? usage.input_tokens : null,
        input_tokens_details: {
            cached_tokens: typeof usage.input_tokens_details?.cached_tokens === "number"
                ? usage.input_tokens_details.cached_tokens
                : null,
        },
        output_tokens: typeof usage.output_tokens === "number" ? usage.output_tokens : null,
        output_tokens_details: {
            reasoning_tokens: typeof usage.output_tokens_details?.reasoning_tokens === "number"
                ? usage.output_tokens_details.reasoning_tokens
                : null,
        },
        total_tokens: typeof usage.total_tokens === "number" ? usage.total_tokens : null,
    };
}
function sanitizeEventForTransport(event) {
    return {
        attributionQuality: event.attributionQuality,
        cost: event.cost
            ? {
                amount: event.cost.amount,
                currency: event.cost.currency,
                metadata: sanitizeMetadata(event.cost.metadata),
                priceVersion: event.cost.priceVersion,
                source: event.cost.source,
            }
            : undefined,
        customerId: event.customerId,
        durationMs: event.durationMs,
        environment: event.environment,
        externalCustomerId: event.externalCustomerId,
        feature: event.feature,
        granularity: event.granularity,
        idempotencyKey: event.idempotencyKey,
        metadata: sanitizeMetadata(event.metadata),
        model: event.model,
        occurredAt: event.occurredAt,
        operation: event.operation,
        promptType: event.promptType,
        provider: event.provider,
        providerRequestId: event.providerRequestId,
        providerResponseId: event.providerResponseId,
        status: event.status,
        traceId: event.traceId,
        units: event.units?.map((unit) => ({
            billableQuantity: unit.billableQuantity,
            metadata: sanitizeMetadata(unit.metadata),
            providerRawKey: unit.providerRawKey,
            quantity: unit.quantity,
            unitName: unit.unitName,
            unitType: unit.unitType,
        })),
        usage: sanitizeOpenAiUsage(event.usage),
    };
}
export function normalizeOpenAiUsage(usage) {
    const inputTokens = Math.max(0, Math.round(usage?.input_tokens ?? 0));
    const cachedTokens = Math.min(inputTokens, Math.max(0, Math.round(usage?.input_tokens_details?.cached_tokens ?? 0)));
    const outputTokens = Math.max(0, Math.round(usage?.output_tokens ?? 0));
    const reasoningTokens = Math.max(0, Math.round(usage?.output_tokens_details?.reasoning_tokens ?? 0));
    const totalTokens = Math.max(0, Math.round(usage?.total_tokens ?? inputTokens + outputTokens));
    return {
        cachedTokens,
        inputTokens,
        outputTokens,
        reasoningTokens,
        totalTokens,
        uncachedInputTokens: Math.max(0, inputTokens - cachedTokens),
    };
}
function usageFromResponse(response) {
    if (!response || typeof response !== "object") {
        return null;
    }
    const usage = response.usage;
    return usage && typeof usage === "object" ? usage : null;
}
export function createMargins(options) {
    if (!options.writeKey) {
        throw new Error("Traket writeKey is required.");
    }
    const endpoint = options.endpoint ?? DEFAULT_ENDPOINT;
    const fetchImpl = options.fetch ?? globalThis.fetch;
    const batchSize = positiveInteger(options.batchSize, 20);
    const flushIntervalMs = positiveInteger(options.flushIntervalMs, 5_000);
    const queue = [];
    let timer = null;
    if (!fetchImpl) {
        throw new Error("A fetch implementation is required.");
    }
    function prepareEventForTransport(event) {
        return sanitizeEventForTransport({
            ...event,
            idempotencyKey: event.idempotencyKey ?? makeIdempotencyKey(),
            occurredAt: event.occurredAt ?? new Date().toISOString(),
        });
    }
    async function sendEvents(events) {
        const response = await fetchImpl(endpoint, {
            body: JSON.stringify({ events }),
            headers: {
                Authorization: `Bearer ${options.writeKey}`,
                "Content-Type": "application/json",
            },
            method: "POST",
        });
        if (!response.ok) {
            const message = await response.text().catch(() => "");
            throw new Error(`Traket ingest failed with ${response.status}${message ? `: ${message}` : ""}`);
        }
        return (await response.json());
    }
    function scheduleFlush() {
        if (timer || queue.length === 0) {
            return;
        }
        timer = setTimeout(() => {
            timer = null;
            void flush();
        }, flushIntervalMs);
        if (typeof timer === "object" && "unref" in timer) {
            timer.unref();
        }
    }
    async function flush() {
        if (timer) {
            clearTimeout(timer);
            timer = null;
        }
        const events = queue.splice(0, queue.length);
        if (events.length === 0) {
            return null;
        }
        return sendEvents(events);
    }
    async function track(event) {
        queue.push(prepareEventForTransport(event));
        if (queue.length >= batchSize) {
            await flush();
            return;
        }
        scheduleFlush();
    }
    async function trackBatch(input) {
        if (!input ||
            !Array.isArray(input.events) ||
            input.events.length === 0 ||
            input.events.length > 100) {
            throw new Error("trackBatch expects between 1 and 100 events.");
        }
        return sendEvents(input.events.map(prepareEventForTransport));
    }
    async function trackOpenAi(call, attribution = {}) {
        const started = Date.now();
        try {
            const response = await call();
            const usage = usageFromResponse(response);
            await track({
                ...attribution,
                durationMs: Date.now() - started,
                model: attribution.model ?? responseModel(response),
                operation: attribution.operation ?? "responses.create",
                provider: "openai",
                providerRequestId: attribution.providerRequestId ?? responseRequestId(response),
                providerResponseId: attribution.providerResponseId ?? responseId(response),
                status: responseStatus(response),
                usage,
            });
            return response;
        }
        catch (error) {
            await track({
                ...attribution,
                durationMs: Date.now() - started,
                metadata: {
                    error_type: error instanceof Error ? error.name || "Error" : "UnknownError",
                    ...(attribution.metadata ?? {}),
                },
                operation: attribution.operation ?? "responses.create",
                provider: "openai",
                status: "error",
            });
            throw error;
        }
    }
    return {
        captureUsage: track,
        flush,
        openai: {
            track: trackOpenAi,
        },
        track,
        trackBatch,
    };
}
