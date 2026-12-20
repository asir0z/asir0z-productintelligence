// Client-side *preview* of what the user pasted — for instant on-screen echo
// only ("Detected B0SAMPLE02 · amazon.ca"). It is deliberately NOT the
// authority: the raw string is always sent to Core, whose
// core/src/connectors/amazon/amazon-input.js does the real, tested
// normalization (including marketplace provenance). Keep the patterns here
// in sync with that file, but if they ever drift, Core wins.

const ASIN_PATTERN = /^[A-Z0-9]{10}$/;
const URL_ASIN_PATTERN =
  /\/(?:dp|gp\/product|gp\/aw\/d|exec\/obidos\/asin)\/([A-Z0-9]{10})(?:[/?]|$)/i;

// Mirrors HOSTNAME_MARKETPLACE in core/src/connectors/amazon/amazon-input.js.
const HOSTNAME_MARKETPLACE: Record<string, string> = {
  "amazon.com": "US",
  "amazon.co.uk": "UK",
  "amazon.de": "DE",
  "amazon.fr": "FR",
  "amazon.it": "IT",
  "amazon.es": "ES",
  "amazon.ca": "CA",
  "amazon.com.mx": "MX",
  "amazon.co.jp": "JP",
  "amazon.in": "IN",
  "amazon.com.tr": "TR",
  "amazon.com.au": "AU",
  "amazon.nl": "NL",
  "amazon.se": "SE",
  "amazon.pl": "PL",
  "amazon.sg": "SG",
  "amazon.ae": "AE",
  "amazon.sa": "SA",
  "amazon.eg": "EG",
  "amazon.com.br": "BR",
};

export type InputPreview =
  | { kind: "asin"; asin: string; marketplace: string | null }
  | { kind: "url"; asin: string | null; marketplace: string | null; hostname: string }
  | { kind: "unknown" };

export function previewAmazonInput(raw: string): InputPreview {
  const trimmed = raw.trim();
  if (trimmed === "") return { kind: "unknown" };

  const upper = trimmed.toUpperCase();
  if (ASIN_PATTERN.test(upper)) {
    return { kind: "asin", asin: upper, marketplace: null };
  }

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return { kind: "unknown" };
  }
  const hostname = url.hostname.toLowerCase().replace(/^www\./, "");
  if (!hostname.startsWith("amazon.")) return { kind: "unknown" };

  const match = url.pathname.match(URL_ASIN_PATTERN);
  return {
    kind: "url",
    asin: match ? match[1].toUpperCase() : null,
    marketplace: HOSTNAME_MARKETPLACE[hostname] ?? null,
    hostname,
  };
}
