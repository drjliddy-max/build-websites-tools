// purchase-attribution — reusable, cookieless, PII-free first-touch landing-page
// and experiment attribution contract shared across applicable portfolio websites.
//
// Privacy contract:
//   - No cookies, no cross-site identifiers, no emails/tokens/query params persisted.
//   - Intended for browser sessionStorage + explicit first-party checkout handoff.
//   - Respects child-directed and client-managed boundaries (consumers opt in per site).

export const ATTRIBUTION_STORAGE_KEY = "bwt_landing_attribution_v1";

const SAFE_EXP_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}/;

function stripTrailingSlash(pathname) {
  if (!pathname || pathname === "/") return "/";
  const trimmed = pathname.replace(/\/+$/, "");
  return trimmed || "/";
}

function normalizeBlogHtmlPath(pathname) {
  // Canonicalize static /blog/<slug>.html -> /blog/<slug> so attribution matches GSC/experiment keys.
  const m = /^(\/blog\/[^/]+)\.html$/i.exec(pathname);
  return m ? m[1] : pathname;
}

/**
 * Normalize a landing-page URL into its canonical, query-free, hash-free form.
 * When `ownHosts` is provided, rejects URLs whose hostname is outside the site's own hosts.
 * When `canonicalHost` is provided, normalizes apex/www variants onto that host.
 */
export function normalizeAttributionPageUrl(rawUrl, options = {}) {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 500) return null;

  let parsed;
  try {
    if (trimmed.startsWith("/") && options.canonicalHost) {
      parsed = new URL(`https://${options.canonicalHost}${trimmed}`);
    } else {
      parsed = new URL(trimmed);
    }
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  const host = parsed.hostname.toLowerCase();
  if (!host || host.includes("localhost") && !options.allowLocalhost) {
    if (!options.allowLocalhost && (host === "localhost" || host === "127.0.0.1")) return null;
  }

  if (Array.isArray(options.ownHosts) && options.ownHosts.length > 0) {
    const allowed = new Set(options.ownHosts.map((h) => String(h).trim().toLowerCase()));
    if (!allowed.has(host)) return null;
  }

  const outHost = options.canonicalHost ? String(options.canonicalHost).trim().toLowerCase() : host;
  const pathname = stripTrailingSlash(normalizeBlogHtmlPath(parsed.pathname || "/"));
  return `https://${outHost}${pathname === "/" ? "" : pathname}`;
}

/** Sanitize an external/entry referrer: strips query string and hash so zero PII/tokens leak. */
export function normalizeEntryReferrer(rawReferrer) {
  if (typeof rawReferrer !== "string") return null;
  const trimmed = rawReferrer.trim();
  if (!trimmed || trimmed.length > 500) return null;
  try {
    const u = new URL(trimmed);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    const path = stripTrailingSlash(u.pathname || "/");
    return `${u.protocol}//${u.hostname.toLowerCase()}${path === "/" ? "" : path}`.slice(0, 200);
  } catch {
    return null;
  }
}

function pathOfCanonicalUrl(url) {
  if (!url) return null;
  try {
    return stripTrailingSlash(normalizeBlogHtmlPath(new URL(url).pathname || "/"));
  } catch {
    return null;
  }
}

/**
 * First-touch same-session attribution resolver.
 * - Preserves an already-captured valid landingPage in the same browser session.
 * - If no prior attribution exists and `referrer` is a same-origin page (e.g. a static
 *   /blog/<slug> page that linked into the Next.js scan flow), captures that same-origin
 *   referrer as the true first landing page without modifying the static blog page.
 */
export function resolveLandingAttribution({
  currentUrl,
  referrer = null,
  existing = null,
  nowIso = new Date().toISOString(),
  ownHosts = [],
  canonicalHost = null,
  experimentByPath = null,
} = {}) {
  const normOpts = { ownHosts, canonicalHost };
  const existingLanding = existing && typeof existing === "object"
    ? normalizeAttributionPageUrl(existing.landingPage, normOpts)
    : null;
  if (existingLanding) {
    const existingExp = typeof existing.experimentId === "string" && SAFE_EXP_ID.test(existing.experimentId)
      ? existing.experimentId
      : (experimentByPath ? (experimentByPath[pathOfCanonicalUrl(existingLanding)] ?? null) : null);
    return {
      landingPage: existingLanding,
      experimentId: existingExp,
      entryReferrer: normalizeEntryReferrer(existing.entryReferrer),
      capturedAt: typeof existing.capturedAt === "string" && ISO_DATE_RE.test(existing.capturedAt)
        ? existing.capturedAt.slice(0, 32)
        : nowIso,
    };
  }

  const sameOriginReferrer = ownHosts.length > 0
    ? normalizeAttributionPageUrl(referrer, normOpts)
    : null;
  const currentCanonical = normalizeAttributionPageUrl(currentUrl, normOpts);
  const landingPage = sameOriginReferrer || currentCanonical;
  if (!landingPage) return null;

  const landingPath = pathOfCanonicalUrl(landingPage);
  const experimentId = experimentByPath && landingPath && typeof experimentByPath[landingPath] === "string" && SAFE_EXP_ID.test(experimentByPath[landingPath])
    ? experimentByPath[landingPath]
    : null;

  return {
    landingPage,
    experimentId,
    entryReferrer: sameOriginReferrer ? null : normalizeEntryReferrer(referrer),
    capturedAt: typeof nowIso === "string" && ISO_DATE_RE.test(nowIso) ? nowIso.slice(0, 32) : new Date().toISOString(),
  };
}

/**
 * Sanitize client-supplied attribution before persisting to checkout_attempts,
 * report_purchases, or Stripe Checkout Session metadata.
 */
export function sanitizeAttributionPayload(raw, options = {}) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const landingPage = normalizeAttributionPageUrl(raw.landingPage ?? raw.landing_page ?? raw.lp, options);
  const rawExp = raw.experimentId ?? raw.experiment_id ?? raw.exp;
  const experimentId = typeof rawExp === "string" && SAFE_EXP_ID.test(rawExp.trim()) ? rawExp.trim() : null;
  const entryReferrer = normalizeEntryReferrer(raw.entryReferrer ?? raw.entry_referrer ?? raw.ref);
  const rawCap = raw.capturedAt ?? raw.captured_at ?? raw.attributionCapturedAt;
  const capturedAt = typeof rawCap === "string" && ISO_DATE_RE.test(rawCap.trim()) ? rawCap.trim().slice(0, 32) : null;

  if (!landingPage && !experimentId && !entryReferrer) return null;
  return { landingPage, experimentId, entryReferrer, capturedAt };
}

/** Append sanitized `lp` (path) and `exp` query params onto a checkout URL without leaking PII. */
export function appendAttributionToUrl(targetUrl, attribution) {
  if (typeof targetUrl !== "string" || !targetUrl) return targetUrl;
  if (!attribution || typeof attribution !== "object") return targetUrl;
  try {
    const isRelative = targetUrl.startsWith("/");
    const parsed = new URL(isRelative ? `https://placeholder.local${targetUrl}` : targetUrl);
    if (attribution.landingPage) {
      const p = pathOfCanonicalUrl(attribution.landingPage);
      if (p) parsed.searchParams.set("lp", p);
    }
    if (attribution.experimentId && SAFE_EXP_ID.test(attribution.experimentId)) {
      parsed.searchParams.set("exp", attribution.experimentId);
    }
    if (attribution.capturedAt && ISO_DATE_RE.test(attribution.capturedAt)) {
      parsed.searchParams.set("attr_at", attribution.capturedAt.slice(0, 10));
    }
    return isRelative ? `${parsed.pathname}${parsed.search}${parsed.hash}` : parsed.toString();
  } catch {
    return targetUrl;
  }
}

const EXCLUDED_CLASSIFICATIONS = new Set(["owner_test", "internal_comp", "fraudulent", "duplicate"]);

/**
 * Aggregate isolated/production checkout attempts, confirmed purchases, refunds,
 * and net revenue for a specific experiment + canonical page + post-deploy window.
 *
 * Strictly excludes owner_test / internal_comp / fraudulent / duplicate / test_mode rows,
 * distinguishes scan starts, completed scans, checkout attempts, confirmed purchases,
 * refunds, gross revenue, refunded revenue, and net revenue, and discloses any
 * pre-attribution coverage gap when `attributionCoverageFrom > deployedOn`.
 */
export function aggregateAttributedPurchaseEvidence({
  attempts = [],
  purchases = [],
  siteDomain,
  experimentId,
  page,
  deployedOn = null,
  checkOn = null,
  windowStart = null,
  windowEnd = null,
  attributionCoverageFrom = null,
  scanStarts = null,
  completedScans = null,
  ownHosts = [],
} = {}) {
  const canonicalHost = String(siteDomain || "").trim().toLowerCase();
  const normOpts = { ownHosts: ownHosts.length ? ownHosts : [canonicalHost, `www.${canonicalHost}`], canonicalHost };
  const targetPage = normalizeAttributionPageUrl(page, normOpts);

  const inWindow = (isoTs) => {
    if (typeof isoTs !== "string" || !ISO_DATE_RE.test(isoTs)) return false;
    const d = isoTs.slice(0, 10);
    if (deployedOn && d < deployedOn) return false;
    if (windowStart && d < windowStart) return false;
    if (windowEnd && d > windowEnd) return false;
    return true;
  };

  const matchesTarget = (row) => {
    if (!row || typeof row !== "object") return false;
    if (row.livemode === false || row.isTest === true) return false;
    const rowPage = normalizeAttributionPageUrl(row.landing_page ?? row.landingPage, normOpts);
    const rowExp = row.experiment_id ?? row.experimentId ?? null;
    if (targetPage && rowPage) {
      if (rowPage !== targetPage) return false;
      if (rowExp && experimentId && rowExp !== experimentId) return false;
      return true;
    }
    return Boolean(experimentId && rowExp && rowExp === experimentId);
  };

  let checkoutAttempts = 0;
  for (const a of Array.isArray(attempts) ? attempts : []) {
    if (!matchesTarget(a)) continue;
    if (!inWindow(a.created_at ?? a.createdAt)) continue;
    checkoutAttempts += 1;
  }

  let confirmedPurchases = 0;
  let refundCount = 0;
  let grossCents = 0;
  let refundedCents = 0;
  let excludedNonCustomerCount = 0;

  for (const p of Array.isArray(purchases) ? purchases : []) {
    if (!matchesTarget(p)) continue;
    const status = String(p.status ?? "").toLowerCase();
    if (status !== "paid") continue;
    if (!inWindow(p.paid_at ?? p.paidAt ?? p.created_at ?? p.createdAt)) continue;

    const cls = String(p.purchase_classification ?? p.purchaseClassification ?? "external_customer").toLowerCase();
    if (EXCLUDED_CLASSIFICATIONS.has(cls)) {
      excludedNonCustomerCount += 1;
      continue;
    }

    const amt = Number(p.amount_cents ?? p.amountCents ?? 0);
    const refAmt = Number(p.refunded_amount_cents ?? p.refundedAmountCents ?? (cls === "refunded" ? amt : 0));
    if (!Number.isFinite(amt) || amt < 0) continue;

    confirmedPurchases += 1;
    grossCents += amt;

    const clampedRefund = Number.isFinite(refAmt) && refAmt > 0 ? Math.min(amt, refAmt) : 0;
    if (cls === "refunded" || clampedRefund > 0) {
      refundedCents += clampedRefund;
      if (cls === "refunded" || clampedRefund >= amt) {
        refundCount += 1;
      }
    }
  }

  const netConfirmedPurchases = Math.max(0, confirmedPurchases - refundCount);
  const netCents = Math.max(0, grossCents - refundedCents);
  const coverageFromDate = typeof attributionCoverageFrom === "string" && ISO_DATE_RE.test(attributionCoverageFrom)
    ? attributionCoverageFrom.slice(0, 10)
    : null;
  const coverageGapDisclosed = Boolean(
    coverageFromDate && deployedOn && coverageFromDate > deployedOn,
  );

  let measurementState = "measured";
  if (!coverageFromDate) {
    measurementState = "incomplete";
  } else if (coverageGapDisclosed && netConfirmedPurchases === 0) {
    measurementState = "partial_coverage";
  } else if (confirmedPurchases === 0 && checkoutAttempts === 0) {
    measurementState = "measured_zero";
  }

  return {
    experimentId: experimentId ?? null,
    siteDomain: canonicalHost,
    page: targetPage,
    eventName: "report_purchase",
    funnelTier: "completed_purchases",
    attributionScope: "experiment_attributed",
    measurementState,
    capturedOn: windowEnd ?? checkOn ?? null,
    windowStart: windowStart ?? deployedOn ?? null,
    windowEnd: windowEnd ?? checkOn ?? null,
    attributionCoverageFrom: coverageFromDate,
    coverageGapDisclosed,
    scanStarts: typeof scanStarts === "number" && Number.isFinite(scanStarts) ? scanStarts : null,
    completedScans: typeof completedScans === "number" && Number.isFinite(completedScans) ? completedScans : null,
    checkoutAttempts,
    confirmedPurchases,
    refundCount,
    netConfirmedPurchases,
    count: netConfirmedPurchases,
    grossRevenueUsd: Number((grossCents / 100).toFixed(2)),
    refundedRevenueUsd: Number((refundedCents / 100).toFixed(2)),
    netRevenueUsd: Number((netCents / 100).toFixed(2)),
    revenueUsd: Number((netCents / 100).toFixed(2)),
    excludedNonCustomerCount,
  };
}
