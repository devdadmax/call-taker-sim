import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { claimVisitorCall, getScenario, recordSpend, spentToday } from "../../src/worker/db";

describe("visitor cap", () => {
  it("allows calls up to the cap and then refuses without counting", async () => {
    const visitor = `v-${crypto.randomUUID()}`;
    expect(await claimVisitorCall(env.DB, visitor, "2026-01-01", 2)).toBe(true);
    expect(await claimVisitorCall(env.DB, visitor, "2026-01-01", 2)).toBe(true);
    expect(await claimVisitorCall(env.DB, visitor, "2026-01-01", 2)).toBe(false);
    const row = await env.DB.prepare("SELECT calls FROM visitor_usage WHERE visitor = ?")
      .bind(visitor)
      .first();
    expect(row).toEqual({ calls: 2 });
  });

  it("starts a fresh count each day", async () => {
    const visitor = `v-${crypto.randomUUID()}`;
    expect(await claimVisitorCall(env.DB, visitor, "2026-01-01", 1)).toBe(true);
    expect(await claimVisitorCall(env.DB, visitor, "2026-01-02", 1)).toBe(true);
  });

  it("refuses everything when the cap is zero", async () => {
    expect(await claimVisitorCall(env.DB, "anyone", "2026-01-01", 0)).toBe(false);
  });
});

describe("spend tracking", () => {
  it("accumulates estimated spend per day", async () => {
    const day = "2026-02-03";
    const usage = { inputTokens: 100, outputTokens: 10, cacheReadTokens: 50, cacheWriteTokens: 0 };
    await recordSpend(env.DB, day, usage, 1500);
    await recordSpend(env.DB, day, usage, 500);
    expect(await spentToday(env.DB, day)).toBe(2000);
    expect(await spentToday(env.DB, "2026-02-04")).toBe(0);
  });
});

describe("scenarios", () => {
  it("validates the stored body when loading", async () => {
    const found = await getScenario(env.DB, "crash-wrong-road");
    expect(found?.scenario.facts.location.matchTokens).toEqual(["9", "county|cr|co"]);
    expect(found?.contentHash).toMatch(/^[0-9a-f]{16}$/);
  });

  it("hides inactive scenarios", async () => {
    await env.DB.prepare("UPDATE scenarios SET active = 0 WHERE id = 'loud-party'").run();
    try {
      expect(await getScenario(env.DB, "loud-party")).toBeNull();
    } finally {
      await env.DB.prepare("UPDATE scenarios SET active = 1 WHERE id = 'loud-party'").run();
    }
  });
});
