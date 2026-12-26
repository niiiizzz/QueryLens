import { test, expect } from "@playwright/test";

test("sample renders on first visit and reload without the database worker", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "static");
  await page.route("**/demo.worker-*.js", (route) => route.abort());
  await page.goto("/");
  for (let visit = 0; visit < 2; visit++) {
    if (visit) await page.reload();
    await expect(page.locator(".hotspot")).toBeVisible({ timeout: 5000 });
    await expect(page.getByText(/Sample plan/).first()).toBeVisible();
    await expect(page.getByText("Loading demo")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Analyze query" }),
    ).toBeEnabled();
  }
});

for (const fallback of [false, true]) {
  test(`full demo data with ${fallback ? "missing archive" : "fast restore"}`, async ({
    page,
  }, info) => {
    test.skip(info.project.name !== "static");
    let requested = false;
    let rebuilt = false;
    page.on("console", (m) => {
      if (m.text().includes("Restoring the demo failed")) rebuilt = true;
    });
    await page.route("**/demo-seed-*.bin", (route) => {
      requested = true;
      return fallback ? route.abort() : route.continue();
    });
    await page.goto("/");
    await page.locator(".cm-content").click();
    await page.keyboard.press("Control+a");
    await page.keyboard.insertText(
      "SELECT id FROM orders UNION ALL SELECT id FROM customers",
    );
    await page.getByRole("button", { name: "Analyze query" }).click();
    await expect(page.locator(".metrics")).toContainText("64,000");
    expect(requested).toBe(true);
    expect(rebuilt).toBe(fallback);
  });
}

test("analyze, simulate, share, and edit SQL", async ({ page }, info) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  if (info.project.name === "static")
    page.on("request", (r) => {
      if (new URL(r.url()).pathname.startsWith("/api/"))
        errors.push("Static demo attempted API access");
    });
  const button = (name) => page.getByRole("button", { name });
  await page.setViewportSize({ width: 1280, height: 1010 });
  const response = await page.goto("/");
  expect(response.headers()["content-security-policy"]).toContain(
    "frame-ancestors 'none'",
  );
  expect(response.headers()["x-content-type-options"]).toBe("nosniff");
  await expect(
    page.getByRole("heading", { name: "Query analyzer" }),
  ).toBeVisible();
  await expect(button("Analyze query")).toBeEnabled();
  await button("Analyze query").click();
  await expect(button("Analyze query")).toBeEnabled();
  await expect(page.getByText(/Last run/)).toBeVisible();
  await button("Query history").click();
  await expect(
    page.getByRole("button", { name: /SELECT o.id/ }).first(),
  ).toBeVisible();
  await button("Query analyzer").click();
  if (process.env.CAPTURE_DEMO && info.project.name === "static")
    await page.screenshot({ path: "docs/analyzer.png", fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator(".hotspot")).toBeVisible();
  await expect(page.getByText("Self time", { exact: true })).toBeInViewport();
  await expect(button("Graph")).toBeInViewport();
  expect(
    await page.evaluate(() => document.body.scrollWidth),
  ).toBeLessThanOrEqual(390);
  if (process.env.CAPTURE_DEMO && info.project.name === "static")
    await page.screenshot({ path: "test-results/mobile.png", fullPage: true });
  await page.setViewportSize({ width: 1280, height: 1010 });
  const hotspot = await page.locator(".hotspot").innerText();
  await page.locator(".hotspot").click();
  await expect(page.locator(".chosen .operation")).toHaveText(hotspot, {
    useInnerText: true,
  });
  await expect(page.locator(".details")).toBeVisible();
  await button("Graph").click();
  await expect(page.locator(".flow")).toBeVisible();
  await button(/^Tree$/).click();
  await expect(page.locator(".operation .warning").first()).toBeVisible();
  await page.locator(".segments button").nth(1).hover();
  await expect(page.locator(".tracked .operation")).toHaveText(
    await page.locator(".hotspot").innerText(),
    { useInnerText: true },
  );
  await button(/Recommendations/).click();
  await button("Simulate index").first().click();
  await page.getByRole("checkbox").nth(1).check();
  await expect(button(/Run simulation/)).toContainText("(2)");
  await button(/Run simulation/).click();
  await expect(page.getByText("Inspect new plan")).toBeVisible();
  await button("Close").click();
  await button("Copy Markdown Summary").click();
  await expect(page.getByText("Copied to clipboard")).toBeVisible();
  const report = await page.evaluate(() => navigator.clipboard.readText());
  expect(report).toContain("Demo median execution time");
  expect(report).toContain("SELECT o.id");
  await page.emulateMedia({ media: "print" });
  await expect(page.locator(".printReport")).toBeVisible();
  await expect(page.locator(".printReport")).toHaveText(report);
  await expect(page.locator(".editor")).toBeHidden();
  await page.emulateMedia({ media: "screen" });
  await expect(button("Output")).toHaveCount(0);
  const editor = page.locator(".cm-content");
  await editor.click();
  await page.keyboard.press("Control+a");
  await page.keyboard.insertText("select id from orders limit 10");
  await page.keyboard.press("Shift+Alt+f");
  await expect(editor).toContainText("SELECT");
  await page.keyboard.press("Control+a");
  await page.keyboard.insertText("SELECT orders");
  await page.keyboard.type(".");
  await expect(page.getByRole("option", { name: /customer_id/ })).toBeVisible();
  await button("Query history").click();
  page.once("dialog", (d) => d.accept());
  await button("Clear history").click();
  await expect(
    page.getByText("Run a query or import a plan to start your history."),
  ).toBeVisible();
  expect(errors).toEqual([]);
});
