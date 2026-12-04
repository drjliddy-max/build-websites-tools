/**
 * gate-seo: orphaned sitemap routes.
 *
 * Context (2026-12-03): daily-rise.com/contact was in the sitemap, but no page
 * linked to it; its only reference was its own canonical tag. It drew zero search
 * impressions for 91 days, and Google's page-indexing report (2026-11-29) listed 21
 * "Crawled - currently not indexed" URLs for the site. gate-seo already failed a
 * linked page MISSING from the sitemap; it never checked the reverse, so the orphan
 * passed every gate. A live measurement of all eight production consumers that day
 * found two orphans: daily-rise.com /contact and adaauditreport.com /success-stories.
 *
 * These tests target the exported policy helper, not main(), per
 * docs/GATE_MODULE_CONTRACT.md: main() needs a running site.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { findOrphanedSitemapRoutes } from "../gate-seo";

const sources = (entries: Record<string, string[]>) =>
  new Map(Object.entries(entries).map(([path, from]) => [path, new Set(from)]));

test("daily-rise 2026-12-03 shape: a sitemap route linked only from itself is an orphan", () => {
  const sitemap = ["/", "/accessibility", "/contact", "/privacy", "/terms"];
  const discovered = sources({
    "/accessibility": ["/", "/contact"],
    "/privacy": ["/", "/terms"],
    "/terms": ["/"],
    "/contact": ["/contact"], // self-reference only
  });
  assert.deepEqual(findOrphanedSitemapRoutes(sitemap, discovered), ["/contact"]);
});

test("a sitemap route never seen as a link target is an orphan", () => {
  assert.deepEqual(
    findOrphanedSitemapRoutes(["/", "/success-stories"], sources({})),
    ["/success-stories"],
  );
});

test("a route linked from any other checked page passes", () => {
  const discovered = sources({ "/contact": ["/", "/contact"], "/guides": ["/blog"] });
  assert.deepEqual(findOrphanedSitemapRoutes(["/", "/contact", "/guides"], discovered), []);
});

test('"/" is exempt even with no inbound link', () => {
  assert.deepEqual(findOrphanedSitemapRoutes(["/"], sources({})), []);
});

test("allowedOrphanRoutes records a deliberate exception instead of failing", () => {
  assert.deepEqual(
    findOrphanedSitemapRoutes(["/", "/contact", "/landing"], sources({}), ["/landing"]),
    ["/contact"],
  );
});

test("an allowedOrphanRoutes entry with a trailing slash still matches", () => {
  assert.deepEqual(findOrphanedSitemapRoutes(["/", "/contact"], sources({}), ["/contact/"]), []);
});

test("orphans are reported in stable sorted order", () => {
  assert.deepEqual(
    findOrphanedSitemapRoutes(["/z", "/", "/a", "/m"], sources({})),
    ["/a", "/m", "/z"],
  );
});
