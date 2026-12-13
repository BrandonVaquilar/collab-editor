import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test, type Browser, type Page } from "@playwright/test";

/** A separate browser context per person: separate cookies, like two laptops. */
async function signIn(browser: Browser, name: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.goto("/");
  await page.getByRole("button", { name }).click();
  await page.getByRole("button", { name: /Demo/ }).click();
  return page;
}

async function openFile(page: Page, folder: string, file: string): Promise<void> {
  await page.getByRole("treeitem", { name: folder }).getByRole("button").first().click();
  await page.getByRole("button", { name: file, exact: true }).click();
  await expect(page.locator(".cm-content")).toBeVisible();
}

test("two people edit one file live and it is saved to disk", async ({ browser }) => {
  const alice = await signIn(browser, "Alice");
  const bob = await signIn(browser, "Bob");
  await openFile(alice, "src", "greet.ts");
  await openFile(bob, "src", "greet.ts");
  await expect(alice.locator(".cm-content")).toContainText("export function greet");

  // Alice types at the end of the file; Bob sees it.
  await alice.locator(".cm-content").click();
  await alice.keyboard.press("Control+End");
  await alice.keyboard.type("\n// typed by Alice");
  await expect(bob.locator(".cm-content")).toContainText("// typed by Alice");

  // Bob types at the top at the same time; both converge.
  await bob.locator(".cm-content").click();
  await bob.keyboard.press("Control+Home");
  await bob.keyboard.type("// typed by Bob\n");
  for (const page of [alice, bob]) {
    await expect(page.locator(".cm-content")).toContainText("// typed by Bob");
    await expect(page.locator(".cm-content")).toContainText("// typed by Alice");
  }

  // Each sees the other's named cursor and avatar.
  await expect(alice.locator(".cm-ySelectionInfo", { hasText: "Bob" })).toBeAttached();
  await expect(bob.locator(".avatars li[title=Alice]")).toBeVisible();

  // The debounced save lands on disk.
  const file = path.join(process.env.E2E_WORKSPACE_ROOT!, "demo/src/greet.ts");
  await expect.poll(() => readFile(file, "utf8"), { timeout: 5000 }).toContain("// typed by Alice");
  expect(await readFile(file, "utf8")).toMatch(/^\/\/ typed by Bob\n/);
});

test("a non-member never sees the workspace", async ({ browser }) => {
  const page = await (await browser.newContext()).newPage();
  await page.goto("/");
  await page.getByRole("button", { name: "Carol" }).click();
  await expect(page.getByText("You're not in any workspace yet")).toBeVisible();
});
