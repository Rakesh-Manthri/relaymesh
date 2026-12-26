import { expect, type Page } from "@playwright/test";

export async function signIn(page: Page, role: "Admin" | "Member") {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
  await expect(page.getByText(/demo|sandbox/i)).toHaveCount(0);
  const admin = role === "Admin";
  await page.locator("#auth-email").fill(admin ? "admin@relaymesh.dev" : "maya@relaymesh.dev");
  await page.locator("#auth-password").fill(admin ? "RelayAdmin!2026" : "RelayMember!2026");
  await page.locator('form button[type="submit"]').click();
  await expect(page.getByRole("heading", { name: "architecture", exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("article").first()).toBeVisible({ timeout: 15_000 });
}

// Use the internal simulation only at the test boundary. No provider keys or
// production UI switches are needed to exercise the picker and real SSE path.
export async function simulateProviders(page: Page) {
  await page.route("**/rooms/*/messages", async (route) => {
    const request = route.request();
    if (request.method() === "GET") {
      const response = await route.fetch();
      const room = await response.json();
      const messages = room.messages.map((message: {providerId: string; modelId: string | null}) =>
        message.providerId === "demo"
          ? { ...message, providerId: "fixture", modelId: message.modelId?.replace(/^demo-/, "") }
          : message);
      return route.fulfill({ response, json: { ...room, messages, availableModels: ["gemini", "gpt"] } });
    }
    const data = request.postDataJSON();
    const selectedModels = data.selectedModels.map((alias: string) => `demo-${alias}`);
    return route.continue({ postData: { ...data, selectedModels } });
  });
}
