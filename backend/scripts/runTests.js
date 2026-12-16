"use strict";

// Runs the backend test suite with NODE_ENV=test, so no test can send transactions to a live chain.
// Set before any module loads, so dotenv (which never overrides existing variables) cannot undo it.

process.env.NODE_ENV = "test";

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const testsDir = path.resolve(__dirname, "../tests");
const testFiles = fs
  .readdirSync(testsDir)
  .filter((file) => file.endsWith(".test.js"))
  .sort()
  .map((file) => path.join("tests", file));

if (testFiles.length === 0) {
  console.error("No test files found in", testsDir);
  process.exit(1);
}

const result = spawnSync(process.execPath, ["--test", ...testFiles], {
  stdio: "inherit",
  env: process.env,
});

process.exit(result.status === null ? 1 : result.status);
