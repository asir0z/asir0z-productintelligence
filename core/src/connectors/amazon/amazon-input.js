import { ConnectorError } from '../errors.js';

const ASIN_PATTERN = /^[A-Z0-9]{10}$/;
const URL_ASIN_PATTERN = /\/(?:dp|gp\/product|gp\/aw\/d|exec\/obidos\/asin)\/([A-Z0-9]{10})(?:[/?]|$)/i;

// Known Amazon marketplace hostnames -> a marketplace hint. Not exhaustive —
// unrecognized Amazon hostnames still parse, just with marketplace: 'UNKNOWN'.
const HOSTNAME_MARKETPLACE = {
  'amazon.com': 'US',
  'amazon.co.uk': 'UK',
  'amazon.de': 'DE',
  'amazon.fr': 'FR',
  'amazon.it': 'IT',
  'amazon.es': 'ES',
  'amazon.ca': 'CA',
  'amazon.com.mx': 'MX',
  'amazon.co.jp': 'JP',
  'amazon.in': 'IN',
  'amazon.com.tr': 'TR',
  'amazon.com.au': 'AU',
  'amazon.nl': 'NL',
  'amazon.se': 'SE',
  'amazon.pl': 'PL',
  'amazon.sg': 'SG',
  'amazon.ae': 'AE',
  'amazon.sa': 'SA',
  'amazon.eg': 'EG',
  'amazon.com.br': 'BR',
};

// Marketplace hint for an Amazon URL (e.g. a payload's own page URL), or null
// when the URL is not an Amazon storefront this table knows. Never throws.
export function marketplaceForUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || rawUrl.trim() === '') return null;
  let url;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    return null;
  }
  return HOSTNAME_MARKETPLACE[url.hostname.toLowerCase().replace(/^www\./, '')] ?? null;
}

// Parses an ASIN or an Amazon product URL into a stable identity, offline —
// no network calls. Throws ConnectorError('INVALID_INPUT', ...) for anything
// that isn't plausibly one of those two shapes. Never guesses a marketplace
// beyond what the hostname/ASIN actually indicate.
export function parseAmazonInput(rawInput) {
  if (typeof rawInput !== 'string' || rawInput.trim() === '') {
    throw new ConnectorError('INVALID_INPUT', 'Amazon input must be a non-empty string', { rawInput });
  }

  const trimmed = rawInput.trim();

  // Bare ASIN.
  const upper = trimmed.toUpperCase();
  if (ASIN_PATTERN.test(upper)) {
    return {
      platform: 'amazon',
      asin: upper,
      canonicalUrl: null,
      marketplace: 'UNKNOWN',
      originalInput: rawInput,
    };
  }

  // Amazon URL.
  let url;
  try {
    url = new URL(trimmed);
  } catch {
    throw new ConnectorError('INVALID_INPUT', 'Input is neither a valid ASIN nor a valid URL', {
      rawInput,
    });
  }

  const hostname = url.hostname.toLowerCase().replace(/^www\./, '');
  if (!hostname.startsWith('amazon.')) {
    throw new ConnectorError('INVALID_INPUT', 'URL is not an Amazon hostname', { rawInput, hostname });
  }

  const match = url.pathname.match(URL_ASIN_PATTERN);
  if (!match) {
    throw new ConnectorError('INVALID_INPUT', 'Amazon URL does not contain a recognizable ASIN', {
      rawInput,
      hostname,
    });
  }

  return {
    platform: 'amazon',
    asin: match[1].toUpperCase(),
    canonicalUrl: `https://${hostname}/dp/${match[1].toUpperCase()}`,
    marketplace: HOSTNAME_MARKETPLACE[hostname] ?? 'UNKNOWN',
    originalInput: rawInput,
  };
}
