import { expect, test } from "@playwright/test";
import { clientAddress } from "./helpers";

test.beforeEach(async ({ page }, testInfo) => {
  await page.setExtraHTTPHeaders({ "cf-connecting-ip": clientAddress(testInfo.testId) });
});

test("static pages carry the security headers", async ({ request }) => {
  const res = await request.get("/");
  expect(res.ok()).toBe(true);
  const headers = res.headers();
  expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(headers["content-security-policy"]).toContain("script-src 'self'");
  expect(headers["x-content-type-options"]).toBe("nosniff");
  expect(headers["x-frame-options"]).toBe("DENY");
  expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
});

test("API responses carry their own security headers", async ({ request }) => {
  const res = await request.get("/api/health", { headers: { "cf-connecting-ip": "10.250.0.1" } });
  expect(res.ok()).toBe(true);
  expect(res.headers()["content-security-policy"]).toContain("default-src 'none'");
  expect(res.headers()["x-content-type-options"]).toBe("nosniff");
});

test("the page runs under its CSP without violations", async ({ page }) => {
  const violations: string[] = [];
  page.on("console", (msg) => {
    if (/Content Security Policy/i.test(msg.text())) violations.push(msg.text());
  });
  await page.goto("/");
  await expect(page.locator(".call-card")).toHaveCount(5);
  await page.goto("/#/rubric");
  await expect(page.getByRole("heading", { name: "How calls are scored" })).toBeVisible();
  expect(violations).toEqual([]);
});

test("sharing metadata, robots.txt, sitemap and preview image are served", async ({
  page,
  request,
}) => {
  await page.goto("/");
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    "href",
    "https://calltaker.hardenwallace.dev/",
  );
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
    "content",
    "https://calltaker.hardenwallace.dev/og-image.png",
  );
  expect(await (await request.get("/robots.txt")).text()).toContain("Sitemap:");
  expect(await (await request.get("/sitemap.xml")).text()).toContain("<urlset");
  const image = await request.get("/og-image.png");
  expect(image.headers()["content-type"]).toBe("image/png");
});

test("unknown pages get the static 404 page", async ({ page }) => {
  const res = await page.goto("/no-such-page");
  expect(res?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
});
