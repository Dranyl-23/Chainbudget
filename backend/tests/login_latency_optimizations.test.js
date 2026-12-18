"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const read = (rel) => fs.readFileSync(path.resolve(__dirname, "../..", rel), "utf8");

describe("Post-login dashboard latency optimizations", () => {
  it("reports summary uses a single $facet aggregation instead of six separate queries", () => {
    const src = read("backend/src/routes/reports.js");
    const summaryStart = src.indexOf('router.get("/summary"');
    const summaryEnd = src.indexOf('router.get("/by-category"');
    assert.ok(summaryStart > -1 && summaryEnd > summaryStart);
    const summarySrc = src.slice(summaryStart, summaryEnd);

    assert.ok(summarySrc.includes("$facet"), "summary must use $facet");
    assert.equal(
      (summarySrc.match(/Transaction\.aggregate\(/g) || []).length,
      1,
      "summary must issue exactly one aggregation"
    );
    assert.ok(!summarySrc.includes("Transaction.countDocuments"), "no per-metric countDocuments");
    assert.ok(summarySrc.includes("requireRole(4)"), "role gate must be preserved");
  });

  it("dashboard page issues its API requests concurrently and reveals content before optional budget data", () => {
    const src = read("frontend/src/app/dashboard/page.tsx");
    assert.ok(src.includes("const txPromise = api.get"));
    assert.ok(src.includes("const repPromise = api.get"));
    assert.ok(src.includes("const budgetPromise = api.get"));
    assert.ok(src.includes("await budgetPromise"));
    const revealIdx = src.indexOf("if (!isCancelled) setLoading(false);");
    const budgetAwaitIdx = src.indexOf("await budgetPromise");
    assert.ok(revealIdx > -1 && revealIdx < budgetAwaitIdx, "skeleton must hide before budget await");
  });

  it("middleware caches only successful verifications (hashed key, short TTL) and never caches failures", () => {
    const src = read("frontend/src/middleware.ts");
    assert.ok(src.includes("verifySessionWithBackend"), "authoritative verification must remain");
    assert.ok(src.includes("verifySessionCached(sessionToken)"));
    assert.ok(src.includes("crypto.subtle.digest(\"SHA-256\""), "cache key must be a token hash");
    assert.ok(src.includes("if (result.valid)"), "only valid results may be cached");
    const ttl = Number((src.match(/VERIFIED_SESSION_TTL_MS = ([\d_]+)/) || [])[1]?.replace(/_/g, ""));
    assert.ok(ttl > 0 && ttl <= 30000, "TTL must stay short (<= 30s)");
  });

  it("landing page prefetches /dashboard and org selector / notifications avoid blocking the critical path", () => {
    assert.ok(read("frontend/src/app/page.tsx").includes('router.prefetch("/dashboard")'));
    assert.ok(read("frontend/src/components/OrgSelector.tsx").includes("seedOrgsFromMemberships"));
    const notif = read("frontend/src/components/NotificationsCenter.tsx");
    assert.ok(notif.includes("setTimeout(() =>") && notif.includes("clearTimeout(startTimer)"));
  });
});
