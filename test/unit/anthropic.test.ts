import { describe, expect, it } from "vitest";
import { AnthropicCaller, transcriptToMessages } from "../../src/core/caller/anthropic";
import { initialCallerState } from "../../src/core/caller/types";
import { AnthropicReviewer } from "../../src/core/review/anthropic";
import { estimateCostMicros } from "../../src/core/usage";
import { scenario, transcript } from "./helpers";

interface Captured {
  url: string;
  headers: Headers;
  body: Record<string, unknown>;
}

/** A fetch that never touches the network: it records the request and returns a canned Messages response. */
function fakeFetch(content: unknown[], stopReason = "end_turn") {
  const calls: Captured[] = [];
  const fn = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    calls.push({
      url: String(input instanceof Request ? input.url : input),
      headers: new Headers(init?.headers),
      body: JSON.parse(String(init?.body)) as Record<string, unknown>,
    });
    return new Response(
      JSON.stringify({
        id: "msg_test",
        type: "message",
        role: "assistant",
        model: "test-model",
        content,
        stop_reason: stopReason,
        stop_sequence: null,
        stop_details: null,
        usage: {
          input_tokens: 1200,
          output_tokens: 40,
          cache_read_input_tokens: 900,
          cache_creation_input_tokens: 0,
        },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };
  return { fetch: fn as typeof fetch, calls };
}

const s = scenario("kitchen-fire");
const turns = transcript(
  ["trainee", "911, what is the address of your emergency?"],
  ["caller", "2217 Alder Street!"],
  ["trainee", "Is anyone still inside?"],
);

describe("transcriptToMessages", () => {
  it("maps speakers to roles and merges consecutive turns from one speaker", () => {
    const messages = transcriptToMessages(
      transcript(
        ["trainee", "Hello?"],
        ["trainee", "911, where are you?"],
        ["caller", "Alder Street"],
      ),
    );
    expect(messages).toEqual([
      { role: "user", content: "Hello?\n911, where are you?" },
      { role: "assistant", content: "Alder Street" },
    ]);
  });
});

describe("AnthropicCaller", () => {
  it("sends the scenario prompt, transcript and model settings, and returns text and usage", async () => {
    const fake = fakeFetch([{ type: "text", text: "Just me and the kids, we're out!" }]);
    const caller = new AnthropicCaller({
      apiKey: "test-key",
      model: "claude-sonnet-5-5",
      refusalFallback: true,
      fetch: fake.fetch,
    });

    const reply = await caller.reply({
      scenario: s,
      transcript: turns,
      state: initialCallerState(),
    });

    expect(reply.text).toBe("Just me and the kids, we're out!");
    expect(reply.refused).toBe(false);
    expect(reply.usage).toEqual({
      inputTokens: 1200,
      outputTokens: 40,
      cacheReadTokens: 900,
      cacheWriteTokens: 0,
    });

    expect(fake.calls).toHaveLength(1);
    const { body, headers, url } = fake.calls[0]!;
    expect(url).toContain("/v1/messages");
    expect(`${headers.get("x-api-key") ?? ""} ${headers.get("authorization") ?? ""}`).toContain(
      "test-key",
    );
    expect(headers.get("anthropic-beta")).toContain("server-side-fallback-2026-07-01");
    expect(body.model).toBe("claude-sonnet-5-5");
    expect(body.fallbacks).toBe("default");
    expect(body.output_config).toEqual({ effort: "low" });
    expect(JSON.stringify(body.system)).toContain("2217 Alder Street");
    expect(body.messages).toHaveLength(3);
  });

  it("omits the fallback beta when disabled", async () => {
    const fake = fakeFetch([{ type: "text", text: "Okay." }]);
    const caller = new AnthropicCaller({
      apiKey: "k",
      model: "m",
      refusalFallback: false,
      fetch: fake.fetch,
    });
    await caller.reply({ scenario: s, transcript: turns, state: initialCallerState() });
    expect(fake.calls[0]!.body.fallbacks).toBeUndefined();
    expect(fake.calls[0]!.headers.get("anthropic-beta")).toBeNull();
  });

  it("flags refusals so the guard can substitute an in-character line", async () => {
    const fake = fakeFetch([], "refusal");
    const caller = new AnthropicCaller({
      apiKey: "k",
      model: "m",
      refusalFallback: true,
      fetch: fake.fetch,
    });
    const reply = await caller.reply({
      scenario: s,
      transcript: turns,
      state: initialCallerState(),
    });
    expect(reply.refused).toBe(true);
    expect(reply.text).toBe("");
  });
});

describe("AnthropicReviewer", () => {
  it("parses structured output and keeps only verbatim evidence", async () => {
    const output = {
      items: [
        {
          id: "took-control",
          rating: "met",
          evidence: "Is anyone still inside?",
          comment: "Direct and calm.",
        },
        {
          id: "neighbor-follow-up",
          rating: "not_met",
          evidence: "I asked about the neighbor",
          comment: "Ask about the other unit.",
        },
      ],
    };
    const fake = fakeFetch([{ type: "text", text: JSON.stringify(output) }]);
    const reviewer = new AnthropicReviewer({
      apiKey: "k",
      model: "m",
      refusalFallback: false,
      fetch: fake.fetch,
    });

    const result = await reviewer.review({ scenario: s, transcript: turns });

    expect(result.status).toBe("completed");
    expect(result.items.map((i) => [i.id, i.rating, i.evidence])).toEqual([
      ["took-control", "met", "Is anyone still inside?"],
      ["neighbor-follow-up", "not_met", ""],
    ]);
    const format = (fake.calls[0]!.body.output_config as { format: { type: string } }).format;
    expect(format.type).toBe("json_schema");
  });

  it("reports a failure instead of throwing on malformed output", async () => {
    const fake = fakeFetch([{ type: "text", text: "not json" }]);
    const reviewer = new AnthropicReviewer({
      apiKey: "k",
      model: "m",
      refusalFallback: false,
      fetch: fake.fetch,
    });
    const result = await reviewer.review({ scenario: s, transcript: turns });
    expect(result.status).toBe("failed");
    expect(result.items.every((i) => i.rating === null)).toBe(true);
  });

  it("skips calls where the trainee said nothing", async () => {
    const fake = fakeFetch([]);
    const reviewer = new AnthropicReviewer({
      apiKey: "k",
      model: "m",
      refusalFallback: false,
      fetch: fake.fetch,
    });
    const result = await reviewer.review({ scenario: s, transcript: [] });
    expect(result.status).toBe("skipped");
    expect(fake.calls).toHaveLength(0);
  });
});

describe("estimateCostMicros", () => {
  it("prices cache reads and writes relative to input", () => {
    const prices = { inputUsdPerMTok: 2, outputUsdPerMTok: 10 };
    expect(
      estimateCostMicros(
        { inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
        prices,
      ),
    ).toBe(2_000_000);
    expect(
      estimateCostMicros(
        { inputTokens: 0, outputTokens: 1000, cacheReadTokens: 0, cacheWriteTokens: 0 },
        prices,
      ),
    ).toBe(10_000);
    expect(
      estimateCostMicros(
        { inputTokens: 0, outputTokens: 0, cacheReadTokens: 1000, cacheWriteTokens: 1000 },
        prices,
      ),
    ).toBe(200 + 2500);
  });
});
