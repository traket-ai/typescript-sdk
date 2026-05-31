export type OpenAiUsage = {
    input_tokens?: number | null;
    input_tokens_details?: {
        cached_tokens?: number | null;
    } | null;
    output_tokens?: number | null;
    output_tokens_details?: {
        reasoning_tokens?: number | null;
    } | null;
    total_tokens?: number | null;
};
export type UsageUnit = {
    billableQuantity?: number | null;
    metadata?: Record<string, string | number | boolean | null>;
    providerRawKey?: string | null;
    quantity: number;
    unitName: string;
    unitType: "request" | "token" | "image" | "audio_second" | "embedding_token" | "tool_call";
};
export type UsageCost = {
    amount: number;
    currency?: string;
    metadata?: Record<string, string | number | boolean | null>;
    priceVersion?: string | null;
    source?: "estimated_catalog" | "csv_import" | "manual_override";
};
export type UsageCaptureEvent = {
    attributionQuality?: "none" | "model" | "user" | "customer";
    cost?: UsageCost | null;
    customerId?: string | null;
    durationMs?: number | null;
    environment?: string | null;
    externalCustomerId?: string | null;
    feature?: string | null;
    granularity?: "request" | "hour" | "day";
    idempotencyKey?: string | null;
    metadata?: Record<string, string | number | boolean | null> | null;
    model?: string | null;
    occurredAt?: string | null;
    operation?: string | null;
    promptType?: string | null;
    provider: string;
    providerRequestId?: string | null;
    providerResponseId?: string | null;
    status?: "success" | "error" | "cancelled" | "timeout";
    traceId?: string | null;
    units?: UsageUnit[];
    usage?: OpenAiUsage | null;
};
export type OpenAiAttribution = Omit<UsageCaptureEvent, "provider" | "status" | "usage" | "durationMs"> & {
    operation?: string;
};
export type MarginsOptions = {
    batchSize?: number;
    endpoint?: string;
    fetch?: typeof fetch;
    flushIntervalMs?: number;
    writeKey: string;
};
export type FlushResult = {
    accepted: number;
    rejected: number;
    results: Array<{
        error?: string;
        eventId?: string;
        index: number;
        status: "inserted" | "duplicate" | "rejected";
    }>;
};
export type TrackBatchInput = {
    events: UsageCaptureEvent[];
};
export declare function normalizeOpenAiUsage(usage: OpenAiUsage | null | undefined): {
    cachedTokens: number;
    inputTokens: number;
    outputTokens: number;
    reasoningTokens: number;
    totalTokens: number;
    uncachedInputTokens: number;
};
export declare function createMargins(options: MarginsOptions): {
    captureUsage: (event: UsageCaptureEvent) => Promise<void>;
    flush: () => Promise<FlushResult | null>;
    openai: {
        track: <T>(call: () => Promise<T>, attribution?: OpenAiAttribution) => Promise<T>;
    };
    track: (event: UsageCaptureEvent) => Promise<void>;
    trackBatch: (input: TrackBatchInput) => Promise<FlushResult>;
};
//# sourceMappingURL=index.d.ts.map