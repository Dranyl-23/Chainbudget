"use strict";

// Runs the backend test suite with NODE_ENV=test, so no test can send transactions to a live chain.
// Set before any module loads, so dotenv (which never overrides existing variables) cannot undo it.

process.env.NODE_ENV = "test";

const { spawnSync } = require("child_process");

const result = spawnSync(process.execPath, ["--test", "tests/*.test.js"], {
  stdio: "inherit",
  env: process.env,
});

process.exit(result.status === null ? 1 : result.status);
