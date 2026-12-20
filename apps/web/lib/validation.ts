const ASIN_PATTERN = /\b(B0[A-Z0-9]{8}|[A-Z0-9]{10})\b/i;
const AMAZON_URL_PATTERN =
  /^https?:\/\/(?:www\.)?(?:amazon\.[a-z.]+)\/[^\s]+$/i;

export interface ParsedAmazonInput {
  amazon_url?: string;
  asin?: string;
  error?: string;
}

function extractAsinFromUrl(url: string): string | null {
  const match = url.match(/\/(?:dp|gp\/product|product)\/([A-Z0-9]{10})/i);
  return match?.[1]?.toUpperCase() ?? null;
}

export function parseAmazonInput(rawValue: string): ParsedAmazonInput {
  const value = rawValue.trim();

  if (!value) {
    return {
      error: "Amazon ürün bağlantısı veya ASIN girin.",
    };
  }

  const isUrl = /^https?:\/\//i.test(value);

  if (isUrl) {
    if (!AMAZON_URL_PATTERN.test(value)) {
      return {
        error: "Geçerli bir Amazon ürün bağlantısı girin.",
      };
    }

    const asin = extractAsinFromUrl(value);

    if (!asin) {
      return {
        error: "Bağlantıdan ASIN çıkarılamadı. ASIN kodunu doğrudan girin.",
      };
    }

    return {
      amazon_url: value,
      asin,
    };
  }

  const asinMatch = value.match(ASIN_PATTERN);

  if (!asinMatch) {
    return {
      error: "Geçerli bir ASIN kodu girin (ör. B0SAMPLE01).",
    };
  }

  const asin = asinMatch[1].toUpperCase();

  return {
    amazon_url: `https://www.amazon.com/dp/${asin}`,
    asin,
  };
}
