import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeAttributionPageUrl,
  resolveLandingAttribution,
  sanitizeAttributionPayload,
  appendAttributionToUrl,
  aggregateAttributedPurchaseEvidence,
} from "../purchase-attribution.js";

const OWN_HOSTS = ["adaauditreport.com", "www.adaauditreport.com"];
const EXP_MAP = {
  "/blog/is-my-website-ada-compliant": "ada-is-my-website-compliant-2026-12",
  "/ada-compliance-audit-price": "ada-compliance-audit-price-2026-12",
};

test("normalizeAttributionPageUrl strips query params/PII, normalizes www and .html blog paths, and rejects foreign hosts", () => {
  assert.equal(
    normalizeAttributionPageUrl("https://www.adaauditreport.com/blog/is-my-website-ada-compliant.html?email=buyer@example.com#top", {
      ownHosts: OWN_HOSTS,
      canonicalHost: "adaauditreport.com",
    }),
    "https://adaauditreport.com/blog/is-my-website-ada-compliant",
  );
  assert.equal(
    normalizeAttributionPageUrl("https://evil.example/blog/is-my-website-ada-compliant", {
      ownHosts: OWN_HOSTS,
      canonicalHost: "adaauditreport.com",
    }),
    null,
  );
});

test("resolveLandingAttribution captures static-HTML same-origin referrer without editing static blog pages and keeps first touch", () => {
  // Visitor lands on untouched static /blog/is-my-website-ada-compliant, then clicks CTA to /
  const first = resolveLandingAttribution({
    currentUrl: "https://adaauditreport.com/",
    referrer: "https://adaauditreport.com/blog/is-my-website-ada-compliant",
    ownHosts: OWN_HOSTS,
    canonicalHost: "adaauditreport.com",
    experimentByPath: EXP_MAP,
    nowIso: "2026-12-16T12:00:00Z",
  });
  assert.deepEqual(first, {
    landingPage: "https://adaauditreport.com/blog/is-my-website-ada-compliant",
    experimentId: "ada-is-my-website-compliant-2026-12",
    entryReferrer: null,
    capturedAt: "2026-12-16T12:00:00Z",
  });

  // Subsequent SPA navigation preserves first touch verbatim.
  const second = resolveLandingAttribution({
    currentUrl: "https://adaauditreport.com/ada-compliance-audit-price",
    referrer: "https://adaauditreport.com/",
    existing: first,
    ownHosts: OWN_HOSTS,
    canonicalHost: "adaauditreport.com",
    experimentByPath: EXP_MAP,
    nowIso: "2026-12-16T12:05:00Z",
  });
  assert.equal(second?.landingPage, first?.landingPage);
  assert.equal(second?.experimentId, first?.experimentId);
});

test("appendAttributionToUrl and sanitizeAttributionPayload stay bounded and PII-free", () => {
  const sanitized = sanitizeAttributionPayload(
    {
      landingPage: "https://adaauditreport.com/ada-compliance-audit-price?token=secret",
      experimentId: "ada-compliance-audit-price-2026-12",
      entryReferrer: "https://www.google.com/search?q=ada+audit+price",
      capturedAt: "2026-12-16T10:00:00Z",
    },
    { ownHosts: OWN_HOSTS, canonicalHost: "adaauditreport.com" },
  );
  assert.deepEqual(sanitized, {
    landingPage: "https://adaauditreport.com/ada-compliance-audit-price",
    experimentId: "ada-compliance-audit-price-2026-12",
    entryReferrer: "https://www.google.com/search",
    capturedAt: "2026-12-16T10:00:00Z",
  });

  const url = appendAttributionToUrl("/api/leads/42/checkout?audit=abc&token=xyz", sanitized);
  assert.match(url, /lp=%2Fada-compliance-audit-price/);
  assert.match(url, /exp=ada-compliance-audit-price-2026-12/);
  assert.ok(!url.includes("secret"));
});

test("aggregateAttributedPurchaseEvidence separates attempts, confirmed purchases, refunds, net revenue, owner_test exclusions, and coverage gaps", () => {
  const ev = aggregateAttributedPurchaseEvidence({
    siteDomain: "adaauditreport.com",
    experimentId: "ada-is-my-website-compliant-2026-12",
    page: "https://adaauditreport.com/blog/is-my-website-ada-compliant",
    deployedOn: "2026-12-15",
    checkOn: "2027-01-26",
    windowStart: "2026-12-29",
    windowEnd: "2027-01-26",
    attributionCoverageFrom: "2026-12-16",
    scanStarts: 11,
    completedScans: 9,
    attempts: [
      { landing_page: "https://adaauditreport.com/blog/is-my-website-ada-compliant", created_at: "2027-01-05T10:00:00Z" },
      { landing_page: "https://adaauditreport.com/blog/is-my-website-ada-compliant", created_at: "2027-01-08T10:00:00Z" },
      { landing_page: "https://adaauditreport.com/blog/is-my-website-ada-compliant", created_at: "2027-01-12T10:00:00Z" },
      // Unrelated page attempt — ignored
      { landing_page: "https://adaauditreport.com/ada-compliance-audit", created_at: "2027-01-10T10:00:00Z" },
    ],
    purchases: [
      // Confirmed external customer purchase ($49)
      { landing_page: "https://adaauditreport.com/blog/is-my-website-ada-compliant", status: "paid", purchase_classification: "external_customer", amount_cents: 4900, paid_at: "2027-01-05T10:05:00Z" },
      // Confirmed external customer purchase later fully refunded ($49)
      { landing_page: "https://adaauditreport.com/blog/is-my-website-ada-compliant", status: "paid", purchase_classification: "refunded", amount_cents: 4900, refunded_amount_cents: 4900, paid_at: "2027-01-08T10:05:00Z" },
      // Owner test transaction — excluded!
      { landing_page: "https://adaauditreport.com/blog/is-my-website-ada-compliant", status: "paid", purchase_classification: "owner_test", amount_cents: 4900, paid_at: "2027-01-12T10:05:00Z" },
      // Pre-deploy purchase — excluded!
      { landing_page: "https://adaauditreport.com/blog/is-my-website-ada-compliant", status: "paid", purchase_classification: "external_customer", amount_cents: 4900, paid_at: "2026-12-10T10:05:00Z" },
      // Unrelated page purchase — excluded!
      { landing_page: "https://adaauditreport.com/ada-compliance-audit", status: "paid", purchase_classification: "external_customer", amount_cents: 4900, paid_at: "2027-01-15T10:05:00Z" },
    ],
  });

  assert.equal(ev.scanStarts, 11);
  assert.equal(ev.completedScans, 9);
  assert.equal(ev.checkoutAttempts, 3);
  assert.equal(ev.confirmedPurchases, 2);
  assert.equal(ev.refundCount, 1);
  assert.equal(ev.netConfirmedPurchases, 1);
  assert.equal(ev.grossRevenueUsd, 98);
  assert.equal(ev.refundedRevenueUsd, 49);
  assert.equal(ev.netRevenueUsd, 49);
  assert.equal(ev.excludedNonCustomerCount, 1);
  assert.equal(ev.coverageGapDisclosed, true);
  assert.equal(ev.attributionCoverageFrom, "2026-12-16");
  assert.equal(ev.measurementState, "measured");

  // When coverage gap exists and net purchases = 0, measurementState discloses partial_coverage.
  const partial = aggregateAttributedPurchaseEvidence({
    siteDomain: "adaauditreport.com",
    experimentId: "ada-is-my-website-compliant-2026-12",
    page: "https://adaauditreport.com/blog/is-my-website-ada-compliant",
    deployedOn: "2026-12-15",
    checkOn: "2027-01-26",
    windowStart: "2026-12-29",
    windowEnd: "2027-01-26",
    attributionCoverageFrom: "2026-12-16",
    attempts: [],
    purchases: [],
  });
  assert.equal(partial.coverageGapDisclosed, true);
  assert.equal(partial.measurementState, "partial_coverage");
});
