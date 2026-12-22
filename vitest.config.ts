import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      exclude: ["src/main.ts", "src/record-baseline.ts", "src/drill-cli.ts", "src/demo-cli.ts", "src/tools-cli.ts", "src/dashboard-cli.ts", "src/farm-cli.ts"],
      reporter: ["text", "lcov"],
      reportsDirectory: "coverage"
    }
  }
});
