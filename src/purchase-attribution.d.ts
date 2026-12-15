export declare const ATTRIBUTION_STORAGE_KEY: "bwt_landing_attribution_v1";

export interface LandingAttribution {
  landingPage: string;
  experimentId: string | null;
  entryReferrer: string | null;
  capturedAt: string;
}

export interface SanitizedAttribution {
  landingPage: string | null;
  experimentId: string | null;
  entryReferrer: string | null;
  capturedAt: string | null;
}

export interface NormalizeUrlOptions {
  ownHosts?: readonly string[];
  canonicalHost?: string | null;
  allowLocalhost?: boolean;
}

export interface ResolveLandingAttributionInput {
  currentUrl: string;
  referrer?: string | null;
  existing?: Partial<LandingAttribution> | null;
  nowIso?: string;
  ownHosts?: readonly string[];
  canonicalHost?: string | null;
  experimentByPath?: Record<string, string> | null;
}

export interface AttributedPurchaseEvidence {
  experimentId: string | null;
  siteDomain: string;
  page: string | null;
  eventName: "report_purchase";
  funnelTier: "completed_purchases";
  attributionScope: "experiment_attributed";
  measurementState: "measured" | "measured_zero" | "partial_coverage" | "incomplete";
  capturedOn: string | null;
  windowStart: string | null;
  windowEnd: string | null;
  attributionCoverageFrom: string | null;
  coverageGapDisclosed: boolean;
  scanStarts: number | null;
  completedScans: number | null;
  checkoutAttempts: number;
  confirmedPurchases: number;
  refundCount: number;
  netConfirmedPurchases: number;
  count: number;
  grossRevenueUsd: number;
  refundedRevenueUsd: number;
  netRevenueUsd: number;
  revenueUsd: number;
  excludedNonCustomerCount: number;
}

export declare function normalizeAttributionPageUrl(
  rawUrl: string | null | undefined,
  options?: NormalizeUrlOptions,
): string | null;

export declare function normalizeEntryReferrer(
  rawReferrer: string | null | undefined,
): string | null;

export declare function resolveLandingAttribution(
  input: ResolveLandingAttributionInput,
): LandingAttribution | null;

export declare function sanitizeAttributionPayload(
  raw: unknown,
  options?: NormalizeUrlOptions,
): SanitizedAttribution | null;

export declare function appendAttributionToUrl(
  targetUrl: string,
  attribution: Partial<SanitizedAttribution> | null | undefined,
): string;

export declare function aggregateAttributedPurchaseEvidence(input: {
  attempts?: ReadonlyArray<Record<string, unknown>>;
  purchases?: ReadonlyArray<Record<string, unknown>>;
  siteDomain: string;
  experimentId?: string | null;
  page?: string | null;
  deployedOn?: string | null;
  checkOn?: string | null;
  windowStart?: string | null;
  windowEnd?: string | null;
  attributionCoverageFrom?: string | null;
  scanStarts?: number | null;
  completedScans?: number | null;
  ownHosts?: readonly string[];
}): AttributedPurchaseEvidence;
