// Resolves the currency the Amazon actor reports alongside a price into an
// ISO 4217 code. Real junglee/amazon-crawler captures report a display symbol
// ("$"), not a code. Offline and deterministic; never guesses: an ambiguous
// symbol is resolved only through the marketplace the price was observed on,
// and anything unresolvable returns null so the caller keeps the price
// raw-only (the existing "unambiguous amount + currency" rule).

// ISO 4217 codes used by Amazon storefronts (plus a few common neighbours).
// A 3-letter code outside this list is not trusted as a currency.
const ISO_CODES = new Set([
  'USD', 'CAD', 'MXN', 'BRL', 'GBP', 'EUR', 'SEK', 'PLN', 'TRY', 'AED', 'SAR',
  'EGP', 'INR', 'JPY', 'AUD', 'SGD', 'CNY', 'CHF', 'NOK', 'DKK', 'ZAR',
]);

// Symbols that name exactly one currency wherever they appear.
const UNAMBIGUOUS_SYMBOLS = {
  '€': 'EUR',
  '£': 'GBP',
  '₹': 'INR',
  '₺': 'TRY',
  TL: 'TRY',
  'zł': 'PLN',
  'R$': 'BRL',
  'US$': 'USD',
  'C$': 'CAD',
  'CA$': 'CAD',
  'A$': 'AUD',
  'AU$': 'AUD',
  'S$': 'SGD',
  'MX$': 'MXN',
  'د.إ': 'AED',
  'ر.س': 'SAR',
  'ج.م': 'EGP',
};

// Symbols shared by several currencies: only the storefront disambiguates.
// A marketplace not listed for a symbol (e.g. "$" on amazon.de) is a
// contradiction and stays unresolved rather than guessed.
const MARKETPLACE_SYMBOLS = {
  $: { US: 'USD', CA: 'CAD', AU: 'AUD', MX: 'MXN', SG: 'SGD' },
  '¥': { JP: 'JPY' },
  '￥': { JP: 'JPY' },
  kr: { SE: 'SEK' },
};

export function normalizeCurrencyCode(rawCurrency, marketplace = null) {
  if (typeof rawCurrency !== 'string') return null;
  const text = rawCurrency.trim();
  if (text === '') return null;

  const upper = text.toUpperCase();
  if (/^[A-Z]{3}$/.test(upper)) return ISO_CODES.has(upper) ? upper : null;

  if (Object.hasOwn(UNAMBIGUOUS_SYMBOLS, text)) return UNAMBIGUOUS_SYMBOLS[text];

  const byMarketplace = MARKETPLACE_SYMBOLS[text];
  if (byMarketplace && typeof marketplace === 'string') return byMarketplace[marketplace] ?? null;
  return null;
}
