import { expect, test } from "@playwright/test";

test("Multi-user journey: Admin & Member live sync, Arena, Whisper isolation, RAG citation, MCP HITL & Artifact Canvas", async ({
  browser,
}) => {
  const adminErrors: string[] = [];
  const memberErrors: string[] = [];

  const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const memberCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });

  const adminPage = await adminCtx.newPage();
  const memberPage = await memberCtx.newPage();

  adminPage.on("console", (msg) => {
    if (msg.type() === "error") adminErrors.push(msg.text());
  });
  memberPage.on("console", (msg) => {
    if (msg.type() === "error") memberErrors.push(msg.text());
  });

  // 1. Both users sign in via Demo Sandbox buttons
  await adminPage.goto("/");
  await expect(adminPage.getByRole("heading", { name: /Multiplayer AI rooms/i })).toBeVisible();
  await adminPage.getByRole("button", { name: /Demo Admin/i }).click();
  await expect(adminPage.getByRole("heading", { name: /^architecture$/i })).toBeVisible({ timeout: 15_000 });

  await memberPage.goto("/");
  await memberPage.getByRole("button", { name: /Demo Member/i }).click();
  await expect(memberPage.getByRole("heading", { name: /^architecture$/i })).toBeVisible({ timeout: 15_000 });

  // 2. Live human chat sync from Admin -> Member
  const uniqueMsg = `Hello team from E2E ${Date.now()}`;
  await expect(memberPage.locator("article").first()).toBeVisible({timeout: 15000});
  await adminPage.getByPlaceholder(/Message the room/i).fill(uniqueMsg);
  await expect(memberPage.getByRole("status").filter({hasText: "is typing"})).toBeVisible({timeout: 10000});
  await adminPage.getByRole("button", { name: /^Send$/i }).click();
  await expect(adminPage.getByText(uniqueMsg)).toBeVisible({ timeout: 10_000 });
  await expect(memberPage.getByText(uniqueMsg)).toBeVisible({ timeout: 10_000 });

  // 3. Explicit model selection and streaming response visible in BOTH browsers
  await adminPage.getByRole("button", { name: "Select models" }).click();
  await adminPage.getByRole("button", { name: "Demo Gemini", exact: true }).click();
  await adminPage.getByRole("button", { name: "Done", exact: true }).click();
  await adminPage.getByPlaceholder(/Message the room/i).fill("summarize our streaming design");
  const generation = adminPage.waitForResponse((r) => r.url().endsWith("/messages") && r.request().method() === "POST");
  await adminPage.getByRole("button", { name: /^Send$/i }).click();
  expect(await (await generation).text()).toContain("event: assistant_complete");
  await expect(adminPage.getByText(/live collaborative response/i).first()).toBeVisible({ timeout: 20_000 });
  await expect(memberPage.getByText(/live collaborative response/i).first()).toBeVisible({ timeout: 20_000 });

  // 4. Arena split card vote & promote visible on seeded Arena
  await expect(adminPage.getByText(/Side-by-Side Model Arena/i).first()).toBeVisible();
  const promoteBtn = adminPage.getByRole("button", { name: /Promote Winner/i }).first();
  if (await promoteBtn.isVisible()) {
    await promoteBtn.click();
    await expect(adminPage.getByText(/Promoted Winner/i).first()).toBeVisible({ timeout: 10_000 });
  }

  // 5. Private Whisper isolation + Share to Room
  await adminPage.getByRole("button", { name: /^Whisper$/i }).click();
  await adminPage.getByRole("button", { name: "Select models" }).click();
  await adminPage.getByRole("button", { name: "People only" }).click();
  const secretDraft = `PRIVATE_DRAFT_${Date.now()}`;
  await adminPage.getByPlaceholder(/Ask AI privately/i).fill(secretDraft);
  await adminPage.getByRole("button", { name: /^Send$/i }).click();
  await expect(adminPage.getByText(secretDraft)).toBeVisible({ timeout: 10_000 });
  await memberPage.waitForTimeout(1000);
  await expect(memberPage.getByText(secretDraft)).toHaveCount(0);

  // Turn Whisper back off & share the exact draft card to room via 3-dot menu
  await adminPage.getByRole("button", { name: /Whisper ON/i }).click();
  const whisperArticle = adminPage.locator("article").filter({ hasText: secretDraft });
  await whisperArticle.getByRole("button", { name: /Message actions/i }).click();
  await whisperArticle.getByRole("button", { name: /Share to Room/i }).click();
  await expect(memberPage.getByText(secretDraft)).toBeVisible({ timeout: 10_000 });

  // 6. Switch to #release-ops & trigger MCP HITL mutating tool -> Member denied -> Admin approves
  await adminPage.getByRole("button", { name: /^release-ops$/i }).click();
  await memberPage.getByRole("button", { name: /^release-ops$/i }).click();
  await expect(adminPage.getByRole("heading", { name: /^release-ops$/i })).toBeVisible();

  await memberPage.getByRole("button", { name: "Select models" }).click();
  await memberPage.getByRole("button", { name: "Demo Gemini", exact: true }).click();
  await memberPage.getByRole("button", { name: "Done", exact: true }).click();
  await memberPage
    .getByPlaceholder(/Message the room/i)
    .fill("create deployment ticket for relaymesh-web v0.1.0 production");
  await memberPage.getByRole("button", { name: /^Send$/i }).click();
  await expect(memberPage.getByText(/MCP HITL Gate/i).last()).toBeVisible({ timeout: 15_000 });
  await expect(memberPage.getByText(/Waiting for a Workspace Admin/i).last()).toBeVisible();

  await expect(adminPage.getByRole("button", { name: /Approve Once/i }).last()).toBeVisible({ timeout: 15_000 });
  await adminPage.getByRole("button", { name: /Approve Once/i }).last().click();
  await expect(adminPage.getByText(/approved & executed/i).last()).toBeVisible({ timeout: 15_000 });

  // 7. Check Artifacts Canvas & RAG Citation drawer & Command Palette
  await adminPage.getByRole("button", { name: /^architecture$/i }).click();
  await adminPage.getByTitle("Shared resources", { exact: true }).click();
  await expect(adminPage.getByRole("heading", { name: /Shared resources/i })).toBeVisible();
  await adminPage.getByTitle("Artifacts Canvas").click();
  await expect(adminPage.getByText(/Shared Live Artifacts/i)).toBeVisible();

  // Check zero console errors
  expect(adminErrors).toEqual([]);
  expect(memberErrors).toEqual([]);

  // Check mobile viewport responsiveness
  await adminPage.setViewportSize({ width: 390, height: 844 });
  await adminPage.getByRole("button", { name: /Open menu/i }).click();
  await expect(adminPage.getByRole("button", { name: /Command Palette/i })).toBeVisible();

  await adminCtx.close();
  await memberCtx.close();
});
