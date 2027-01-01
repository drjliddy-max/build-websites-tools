/**
 * Deterministic anti-AI-slop checks for generated blog articles.
 *
 * Reused from the EFileForMe blog standard (2026-12-10) so every site in the
 * estate refuses em-dashes, en-dashes used as em-dashes, and high-signal AI
 * filler phrases before queue admission. Runs outside code blocks so technical
 * examples are not falsely flagged.
 */

import { withoutCode } from "./editorialStandard.js";

/** Curated AI-tell phrases that fail closed when found in generated prose. */
export const AI_FILLER_PHRASES = Object.freeze([
  "in today's fast-paced world",
  "in today's digital age",
  "in the ever-evolving",
  "in the realm of",
  "navigating the world of",
  "navigating the complexities",
  "it's important to note that",
  "it is important to note that",
  "when it comes to",
  "look no further",
  "rest assured",
  "unlock the power",
  "unlock the potential",
  "delve into",
  "tapestry of",
  "a testament to",
  "elevate your",
  "game-changer",
  "in conclusion,",
  "at the end of the day",
]);

const EM_DASH_RE = /\u2014/;
const EN_DASH_AS_EM_RE = /\s\u2013\s/;

/**
 * Scan generated article text surfaces for banned long dashes and AI-filler
 * phrases. Code blocks and inline code spans in `body` are excluded via
 * `withoutCode`.
 *
 * @returns {{ code: string, severity: "error", message: string, detail?: string }[]}
 */
export function checkAntiSlop({ title = "", metaDescription = "", body = "", shortAnswer = "", faq = [] } = {}) {
  const findings = [];
  const faqText = Array.isArray(faq)
    ? faq
        .filter((item) => item && typeof item === "object")
        .map((item) => `${item.question ?? ""}\n${item.answer ?? ""}`)
        .join("\n")
    : "";
  const prose = [
    String(title ?? ""),
    String(metaDescription ?? ""),
    withoutCode(String(body ?? "")),
    String(shortAnswer ?? ""),
    faqText,
  ].join("\n");

  if (EM_DASH_RE.test(prose)) {
    findings.push({
      code: "em-dash",
      severity: "error",
      message: "Em-dash (U+2014) is not allowed in generated prose. Use a period, comma, colon, or parentheses.",
      detail: "U+2014",
    });
  }
  if (EN_DASH_AS_EM_RE.test(prose)) {
    findings.push({
      code: "en-dash-as-em",
      severity: "error",
      message: "Spaced en-dash (U+2013) used as an em-dash is not allowed. Rewrite with standard punctuation.",
      detail: "U+2013",
    });
  }

  const lower = prose.toLowerCase();
  for (const phrase of AI_FILLER_PHRASES) {
    if (lower.includes(phrase)) {
      findings.push({
        code: "ai-filler",
        severity: "error",
        message: `AI-filler phrase detected: "${phrase}". Rewrite in plain, direct language.`,
        detail: phrase,
      });
    }
  }

  return findings;
}
