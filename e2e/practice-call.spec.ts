import { expect, test } from "@playwright/test";
import { answer, clientAddress, hangUp, say } from "./helpers";

// Each test is its own client, as far as the per-client rate limits are concerned.
test.beforeEach(async ({ page }, testInfo) => {
  await page.setExtraHTTPHeaders({ "cf-connecting-ip": clientAddress(testInfo.testId) });
});

test("home page lists calls and always shows the practice disclaimer", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#disclaimer")).toContainText("not certified dispatcher training");
  await expect(page.locator(".call-card")).toHaveCount(5);
  // Teasers must not give the call away.
  await expect(page.locator(".call-list")).not.toContainText("fire");
  await expect(page.locator("#caller-note")).toContainText("The caller is scripted");
  await expect(page.locator("#caller-note")).not.toContainText("language model");
});

test("the footer credits the project and links to its source", async ({ page }) => {
  await page.goto("/");
  const footer = page.locator("#site-footer");
  await expect(footer.getByRole("link", { name: "About this project" })).toHaveAttribute(
    "href",
    "https://hardenwallace.dev/projects/call-taker-sim",
  );
  await expect(footer.getByRole("link", { name: "Source on GitHub" })).toHaveAttribute(
    "href",
    "https://github.com/devdadmax/call-taker-sim",
  );
});

test("the scoring rubric is published", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "See how calls are scored." }).click();
  await expect(page.getByRole("heading", { name: "How calls are scored" })).toBeVisible();
  await expect(page.locator(".rubric-table")).toContainText("Asked for the location first");
  await expect(page.locator("#disclaimer")).toBeVisible();
});

test("a well-run structure fire call scores as a strong call", async ({ page }) => {
  await answer(page, "kitchen-fire");

  expect(await say(page, "911, what is the address of your emergency?")).toContain("2217 Alder");
  await page.getByLabel("Location", { exact: true }).fill("2217 Alder St");
  expect(await say(page, "2217 Alder Street, unit A, is that correct?")).toMatch(/^Yes/);
  await page.getByLabel("Location notes").fill("Unit A, cross street Pine");

  expect(await say(page, "Tell me exactly what happened.")).toMatch(/stove/i);
  await page.getByLabel("Incident type").selectOption({ label: "Structure fire" });
  await page.getByLabel("Priority").selectOption("1");
  await page.getByRole("button", { name: "Send to dispatch" }).click();
  await expect(page.locator("#dispatch-state")).toContainText("Dispatched at");

  expect(await say(page, "Is anyone still inside? Is anyone hurt?")).toMatch(/kids|hand/i);
  await say(page, "Stay out of the house and don't go back in for anything.");
  expect(await say(page, "What's your callback number?")).toContain("555-555-0142");
  await page.getByLabel("Callback number").fill("555-555-0142");
  await page.getByLabel("Patients").fill("1");
  await page.getByLabel("Fire / smoke").check();
  await page.getByLabel("Gas or propane").check();
  await page.getByLabel("Children on scene").check();
  await page
    .getByLabel("Narrative")
    .fill("Grease fire spread to cabinets. Caller and 2 kids out. Possible occupant in unit B.");

  await hangUp(page);
  await expect(page.locator("#score")).toHaveText("100");
  await expect(page.locator("#band")).toHaveText("Strong call");
  await expect(page.locator('[data-check="location-first"] .pill')).toHaveText("Pass");
  await expect(page.locator("#review-note")).toContainText("not scored");
});

test("hanging up straight away scores as needs work and explains why", async ({ page }) => {
  await answer(page, "cardiac-arrest");
  await hangUp(page);
  await expect(page.locator("#band")).toHaveText("Needs work");
  await expect(page.locator("#critical-misses")).toContainText("Sent the call to dispatch");
  await expect(page.locator('[data-check="address-correct"]')).toContainText("418 Juniper Court");
  await expect(page.getByRole("heading", { name: "What was really going on" })).toBeVisible();
});

test("the wrong-road caller corrects himself when the location is challenged", async ({ page }) => {
  await answer(page, "crash-wrong-road");
  expect(await say(page, "911, what is the address of your emergency?")).toContain("Highway 9");
  expect(await say(page, "Can you see a mile marker or a landmark near you?")).toContain(
    "County Road 9",
  );
});

test("reloading mid-call restores the transcript, CAD entry and clock", async ({ page }) => {
  await answer(page, "loud-party");
  await say(page, "911, what is the address of your emergency?");
  await page.getByLabel("Location", { exact: true }).fill("905 Sycamore Ln");
  await expect(page.locator("#cad-status")).toHaveText("Saved");

  await page.reload();
  await expect(page.locator("#call-status")).toHaveText("On call");
  await expect(page.locator("#transcript .turn")).toHaveCount(2);
  await expect(page.getByLabel("Location", { exact: true })).toHaveValue("905 Sycamore Ln");
});

test("CAD changes ride along with messages instead of separate autosaves", async ({ page }) => {
  const saves: string[] = [];
  page.on("request", (req) => {
    if (req.url().endsWith("/cad")) saves.push(req.method());
  });
  await answer(page, "loud-party");
  await page.getByLabel("Location", { exact: true }).fill("905 Sycamore Ln");
  await say(page, "911, what is the address of your emergency?");
  await expect(page.locator("#cad-status")).toHaveText("Saved");
  // Past the autosave delay: nothing left to save, so nothing is sent.
  await page.waitForTimeout(3000);
  expect(saves).toEqual([]);

  await page.reload();
  await expect(page.getByLabel("Location", { exact: true })).toHaveValue("905 Sycamore Ln");
});

test("trying the same call again starts a fresh call", async ({ page }) => {
  await answer(page, "loud-party");
  await say(page, "Where are you?");
  await hangUp(page);
  await page.getByRole("link", { name: "Try this call again" }).click();
  await page.getByRole("button", { name: "Answer" }).click();
  await expect(page.locator("#transcript .turn")).toHaveCount(0);
});
