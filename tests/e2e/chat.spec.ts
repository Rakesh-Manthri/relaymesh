import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./sign-in";

async function newChat(page: Page, name: string) {
  await page.getByLabel("Create room").click();
  await page.getByPlaceholder("new-room").fill(name);
  await page.getByPlaceholder("new-room").press("Enter");
  await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();
  await expect(page.getByPlaceholder(/Message the room/)).toBeEnabled();
}

async function send(page: Page, content: string) {
  const input = page.locator("footer textarea");
  await input.fill(content);
  await input.press("Enter");
  await expect(page.locator("article").filter({ hasText: content }).last()).toBeVisible();
  await expect(page.locator("footer textarea")).toHaveValue("");
}

test("Branch copies public history to the selected turn and keeps channels and drafts independent", async ({ page }) => {
  await signIn(page, "Admin");
  const stamp = Date.now();
  const source = `launch-${stamp}`;
  const branch = `design-${stamp}`;
  await newChat(page, source);
  await send(page, "First public turn");
  await page.getByRole("button", { name: "Whisper", exact: true }).click();
  await send(page, "Private draft");
  await page.getByRole("button", { name: /Whisper ON/ }).click();
  await page.locator("article").first().getByLabel("Message actions").click();
  await page.getByRole("button", { name: "Reply", exact: true }).click();
  await send(page, "Branch here");
  await send(page, "Only in original");
  const input = page.locator("footer textarea");
  await input.fill("Unsent original draft");
  await page.locator("article").filter({ hasText: "Branch here" }).getByLabel("Message actions").click();
  await expect(page.getByRole("button", { name: "Fork", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Branch to new chat", exact: true }).click();
  await page.getByLabel("Branch name").fill(branch);
  await page.getByRole("button", { name: "Create branch" }).click();
  await expect(page.getByRole("heading", { name: branch, level: 1 })).toBeVisible();
  await expect(page.locator("article")).toHaveCount(2);
  await expect(page.locator("article").last()).toContainText("First public turn");
  await expect(page.getByText("Private draft")).toHaveCount(0);
  await expect(page.getByText("Only in original")).toHaveCount(0);
  await expect(input).toHaveValue("");
  await send(page, "Only in branch");
  await page.getByRole("button", { name: "Whisper", exact: true }).click();
  await input.fill("Private branch draft");
  await page.getByRole("button", { name: source, exact: true }).click();
  await expect(input).toHaveValue("Unsent original draft");
  await expect(page.getByText("Only in branch")).toHaveCount(0);
  await expect(page.getByText("Only in original")).toBeVisible();
  await page.getByRole("button", { name: branch, exact: true }).click();
  await expect(page.getByPlaceholder(/Ask AI privately/)).toHaveValue("Private branch draft");
  await page.reload();
  await expect(page.getByRole("heading", { name: branch, level: 1 })).toBeVisible();
  await expect(page.getByText("Only in branch")).toBeVisible();
  await expect(page.getByText("Private draft")).toHaveCount(0);
});

test("Personal theme and wallpaper persist, scoped to the current chat on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, "Member");
  await page.getByRole("button", { name: "Select models" }).click();
  await expect(page.locator(".picker-pop")).not.toContainText(/demo/i);
  await page.keyboard.press("Escape");
  const appearance = page.getByRole("button", { name: "Appearance" });
  await appearance.click();
  await page.getByRole("button", { name: /^light$/i }).click();
  await page.getByRole("button", { name: "Lagoon" }).click();
  await page.getByRole("button", { name: "Done" }).click();
  await page.reload();
  const backdrop = page.locator(".chat-background");
  await expect(backdrop).toHaveAttribute("data-wallpaper", "Lagoon");
  await expect(page.locator("html")).not.toHaveClass(/dark/);
  await appearance.click();
  const buffer = await page.screenshot();
  await page.getByLabel("Wallpaper photo").setInputFiles({ name: "mine.png", mimeType: "image/png", buffer });
  await expect(backdrop).toHaveAttribute("data-wallpaper", "Photo");
  await page.keyboard.press("Escape");
  await page.getByLabel("Open menu").click();
  await page.getByRole("button", { name: "release-ops", exact: true }).click();
  await expect(backdrop).toHaveAttribute("data-wallpaper", "Doodles");
  await page.getByLabel("Open menu").click();
  await page.getByRole("button", { name: "architecture", exact: true }).click();
  await expect(backdrop).toHaveAttribute("data-wallpaper", "Photo");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("Image and PDF originals survive upload and rename, restricted by uploader and visibility", async ({ page, browser }) => {
  const member = await browser.newPage();
  const fixture = await browser.newPage();
  await fixture.setContent("<p>Readable PDF release code CERULEAN</p>");
  const pdf = await fixture.pdf();
  const png = await fixture.screenshot();
  await fixture.close();
  await signIn(page, "Admin");
  await signIn(member, "Member");
  const identity = await (await page.request.get("/api/auth/me")).json();
  const root = `/api/rooms/${identity.rooms[0].id}/resources`;
  await page.getByRole("button", { name: "Open shared resources" }).click();
  const fileInput = page.getByLabel("Choose resource file");
  await fileInput.setInputFiles({ name: "empty.txt", mimeType: "text/plain", buffer: Buffer.alloc(0) });
  await expect(page.getByText("This file is empty.")).toBeVisible();
  for (const [filename, buffer, mimeType] of [["map.png", png, "image/png"], ["release.pdf", pdf, "application/pdf"]] as const) {
    const title = `Original ${Date.now()}`;
    const replacement = `Revised ${Date.now()}`;
    await fileInput.setInputFiles({ name: filename, buffer, mimeType });
    await page.getByLabel("Resource name", { exact: true }).fill(title);
    const upload = page.waitForResponse((r) => r.url().endsWith(root) && r.request().method() === "POST");
    await page.getByRole("button", { name: "Upload", exact: true }).click();
    const response = await upload;
    expect(response.status()).toBe(201);
    const { resource } = await response.json();
    expect(resource.title).toBe(title);
    expect(resource.filename).toBe(filename);
    expect(resource.chunkCount).toBe(mimeType === "image/png" ? 0 : 1);
    const card = page.locator("div.rounded-lg.border").filter({ hasText: title }).last();
    await card.locator("summary").click();
    await expect(card.locator("time")).toHaveAttribute("datetime", resource.createdAt);
    await card.getByRole("button", { name: "Rename" }).click();
    await page.getByLabel("New resource name").fill(replacement);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    const updated = page.locator("div.rounded-lg.border").filter({ hasText: replacement }).last();
    await expect(updated.locator("time")).toHaveAttribute("datetime", resource.createdAt);
    expect((await member.request.patch(root, { data: { id: resource.id, title: "Denied" } })).status()).toBe(404);
    const read = await member.request.get(`${root}?download=${resource.id}`);
    expect((await read.body()).equals(buffer)).toBe(true);
    if (mimeType === "image/png") {
      const preview = await member.request.get(`${root}?download=${resource.id}&preview=1`);
      expect(preview.headers()["content-type"]).toBe("image/png");
    }
    expect((await page.request.delete(`${root}?resourceId=${resource.id}`)).ok()).toBeTruthy();
  }
  await member.close();
});

test("Branch boundaries require access and private chats stay private", async ({ browser }) => {
  const admin = await browser.newPage();
  const member = await browser.newPage();
  await signIn(admin, "Admin");
  await signIn(member, "Member");
  const { rooms } = await (await admin.request.get("/api/auth/me")).json();
  const created = await admin.request.post(`/api/workspaces/${rooms[0].workspaceId}/rooms`, {
    data: { name: `private-source-${Date.now()}`, isPrivate: true },
  });
  const { room } = await created.json();
  const root = `/api/rooms/${room.id}`;
  const post = async (isWhisper: boolean) => {
    const result = await admin.request.post(`${root}/messages`, { data: { content: "Private-channel content", isWhisper } });
    expect(result.ok()).toBeTruthy();
    const { messages } = await (await admin.request.get(`${root}/messages`)).json();
    return messages.at(-1).id as string;
  };
  const secret = await post(true);
  const messageId = await post(false);
  const data = { messageId, name: `Private branch ${Date.now()}` };
  expect((await member.request.post(`${root}/branches`, { data })).status()).toBe(403);
  expect((await admin.request.post(`/api/rooms/${rooms[0].id}/branches`, { data })).status()).toBe(404);
  expect((await admin.request.post(`${root}/branches`, { data: { ...data, messageId: secret } })).status()).toBe(404);
  const branch = await admin.request.post(`${root}/branches`, { data });
  expect(branch.status()).toBe(201);
  const { room: copy } = await branch.json();
  expect(copy.isPrivate).toBe(true);
  expect((await member.request.get(`/api/rooms/${copy.id}/messages`)).status()).toBe(403);
  const { messages } = await (await admin.request.get(`/api/rooms/${copy.id}/messages`)).json();
  expect(messages).toHaveLength(1);
  expect(messages[0].id).not.toBe(messageId);
  expect(messages[0].metadata.branchedFromMessageId).toBe(messageId);
  await member.close();
  await admin.close();
});
