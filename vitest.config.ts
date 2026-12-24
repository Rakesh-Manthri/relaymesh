import { defineConfig } from "vitest/config";
import { resolve } from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "@": resolve(__dirname, "./apps/web/src"),
      "@relaymesh/shared": resolve(__dirname, "./packages/shared/src/index.ts"),
      "@relaymesh/mcp-test-server": resolve(__dirname, "./packages/mcp-test-server/src/index.ts"),
      "drizzle-orm": resolve(__dirname, "./apps/web/node_modules/drizzle-orm"),
      "@modelcontextprotocol/client": resolve(
        __dirname,
        "./apps/web/node_modules/@modelcontextprotocol/client",
      ),
    },
  },
  test: {
    globals: true,
    environment: "node",
    testTimeout: 30_000,
    hookTimeout: 30_000,
    fileParallelism: false,
  },
});
