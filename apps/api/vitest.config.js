import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
    setupFiles: ["test/setup.ts"],
    // A hook may wait for a test file's own database (see test/database.ts),
    // which a busy machine can be slow to start and stop.
    hookTimeout: 60_000,
    // Fetches the test files' MongoDB once, before they start; and checks
    // that the tests saw every documented success response.
    globalSetup: ["test/databaseBinary.ts", "test/contractCoverage.ts"],
    // Settings the configuration module requires. Tests never read .env.
    env: {
      PQ_MONGODB_URI: "mongodb://127.0.0.1:27017/puzzlequest_test",
      // Tests that check what's logged turn it on (see test/logs.ts).
      PQ_LOG_LEVEL: "silent",
    },
    // `npm run test:coverage` measures coverage of the server code. The game
    // rules in src/domain must be fully covered. Elsewhere, coverage may not
    // fall below the overall thresholds; when a change raises coverage, the
    // run raises the thresholds in this file (rounded down), and the change
    // is committed with the tests that raised it. src/app.ts only starts the
    // server, which tests don't do. The S3 media store is measured only with
    // the S3 test server (see scripts/start-s3-test-server.sh), as in CI:
    // without one, its tests are skipped.
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      exclude: [
        "src/app.ts",
        ...(process.env.PQ_TEST_S3_ENDPOINT
          ? []
          : ["src/media/s3MediaStore.ts"]),
      ],
      thresholds: {
        autoUpdate: (threshold) => Math.floor(threshold),
        branches: 88,
        functions: 98,
        lines: 95,
        statements: 95,
        "src/domain/**": {
          branches: 100,
          functions: 100,
          lines: 100,
          statements: 100,
        },
      },
    },
  },
});
