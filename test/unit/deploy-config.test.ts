import { readFileSync } from "node:fs";
import { experimental_readRawConfig } from "wrangler";
import { describe, expect, it } from "vitest";

const root = new URL("../../", import.meta.url).pathname;
const { rawConfig } = experimental_readRawConfig({ config: `${root}wrangler.jsonc` });

describe("production wrangler.jsonc", () => {
  it("pins the scripted caller, no review and no model budget", () => {
    expect(rawConfig.vars).toMatchObject({
      ALLOW_MODEL_CALLS: "false",
      CALLER_PROVIDER: "scripted",
      REVIEW_PROVIDER: "none",
      DAILY_LLM_BUDGET_USD: "0",
    });
  });

  it("is served only from the custom domain", () => {
    expect(rawConfig.routes).toEqual([
      { pattern: "calltaker.hardenwallace.dev", custom_domain: true },
    ]);
    expect(rawConfig.workers_dev).toBe(false);
    expect(rawConfig.preview_urls).toBe(false);
  });

  it("serves the UI as static assets without running the Worker", () => {
    expect(rawConfig.assets).toMatchObject({
      directory: "./public",
      run_worker_first: ["/api/*"],
      not_found_handling: "404-page",
    });
  });

  it("has rate limit bindings for the API and for starting calls", () => {
    const names = (rawConfig.ratelimits ?? []).map((r) => r.name);
    expect(names).toEqual(["API_LIMIT", "START_LIMIT"]);
  });

  it("marks the D1 database id as a placeholder to fill in at deploy time", () => {
    const db = rawConfig.d1_databases?.[0];
    expect(db?.binding).toBe("DB");
    expect(db?.database_id).toBe("00000000-0000-4000-8000-000000000000");
    expect(readFileSync(`${root}wrangler.jsonc`, "utf8")).toMatch(/PLACEHOLDER/);
  });

  it("does not ship environments that could override the production vars", () => {
    expect(rawConfig.env).toBeUndefined();
  });
});

describe("static site files", () => {
  const read = (path: string) => readFileSync(`${root}public/${path}`, "utf8");

  it("keeps security headers on every static file", () => {
    const headers = read("_headers");
    expect(headers).toMatch(/^\/\*$/m);
    for (const name of [
      "Content-Security-Policy",
      "X-Content-Type-Options: nosniff",
      "Referrer-Policy",
      "X-Frame-Options: DENY",
    ]) {
      expect(headers).toContain(name);
    }
    expect(headers).toContain("frame-ancestors 'none'");
    expect(headers).toContain("script-src 'self'");
  });

  it("has canonical and sharing metadata on the live URL", () => {
    const html = read("index.html");
    expect(html).toContain('<link rel="canonical" href="https://calltaker.hardenwallace.dev/" />');
    expect(html).toContain('content="https://calltaker.hardenwallace.dev/og-image.png"');
    expect(html).toContain("https://hardenwallace.dev/projects/call-taker-sim");
    expect(html).toContain("https://github.com/devdadmax/call-taker-sim");
    expect(html).toContain("not certified dispatcher training");
    // CSP allows no inline script or style.
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)/);
    expect(html).not.toMatch(/\sstyle=/);
  });

  it("points robots.txt at the sitemap on the live URL", () => {
    expect(read("robots.txt")).toContain(
      "Sitemap: https://calltaker.hardenwallace.dev/sitemap.xml",
    );
    expect(read("sitemap.xml")).toContain("<loc>https://calltaker.hardenwallace.dev/</loc>");
  });
});
