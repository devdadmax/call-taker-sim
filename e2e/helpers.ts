import { expect, type Page } from "@playwright/test";

export async function answer(page: Page, scenarioId: string): Promise<void> {
  await page.goto(`/#/call/${scenarioId}`);
  await page.getByRole("button", { name: "Answer" }).click();
  await expect(page.locator("#call-status")).toHaveText("On call");
}

/** Sends a message and waits for the caller's reply, returning the reply text. */
export async function say(page: Page, text: string): Promise<string> {
  const callerTurns = page.locator("#transcript .turn-caller");
  const before = await callerTurns.count();
  await page.getByLabel("Say to caller").fill(text);
  await page.getByLabel("Say to caller").press("Enter");
  await expect(callerTurns).toHaveCount(before + 1);
  return (await callerTurns.last().locator(".turn-text").textContent()) ?? "";
}

export async function hangUp(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Hang up" }).click();
  await page.getByRole("button", { name: "Confirm hang up" }).click();
  await expect(page.locator("#score")).toBeVisible();
}
