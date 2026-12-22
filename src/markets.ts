export interface Marketplace {
  /** "amazon.de" */
  domain: string;
  currency: string;
}

/** Amazon's marketplaces by two-letter country. Checked live for 0.1.0: us, gb, de. */
export const MARKETPLACES: Record<string, Marketplace> = {
  us: { domain: "amazon.com", currency: "USD" },
  gb: { domain: "amazon.co.uk", currency: "GBP" },
  de: { domain: "amazon.de", currency: "EUR" },
  fr: { domain: "amazon.fr", currency: "EUR" },
  it: { domain: "amazon.it", currency: "EUR" },
  es: { domain: "amazon.es", currency: "EUR" },
  nl: { domain: "amazon.nl", currency: "EUR" },
  be: { domain: "amazon.com.be", currency: "EUR" },
  ie: { domain: "amazon.ie", currency: "EUR" },
  se: { domain: "amazon.se", currency: "SEK" },
  pl: { domain: "amazon.pl", currency: "PLN" },
  tr: { domain: "amazon.com.tr", currency: "TRY" },
  ca: { domain: "amazon.ca", currency: "CAD" },
  mx: { domain: "amazon.com.mx", currency: "MXN" },
  br: { domain: "amazon.com.br", currency: "BRL" },
  jp: { domain: "amazon.co.jp", currency: "JPY" },
  in: { domain: "amazon.in", currency: "INR" },
  au: { domain: "amazon.com.au", currency: "AUD" },
  sg: { domain: "amazon.sg", currency: "SGD" },
  ae: { domain: "amazon.ae", currency: "AED" },
  sa: { domain: "amazon.sa", currency: "SAR" },
  eg: { domain: "amazon.eg", currency: "EGP" },
};

/** "uk" is what people type; the country code is "gb". */
export function normalizeCountry(country: string | undefined): string {
  const c = (country ?? "us").trim().toLowerCase();
  return c === "uk" ? "gb" : c;
}

export function marketplaceOf(country: string): Marketplace | undefined {
  return Object.hasOwn(MARKETPLACES, country) ? MARKETPLACES[country] : undefined;
}

/** The country whose marketplace a URL belongs to: "https://www.amazon.de/dp/…" → "de". */
export function countryOfHost(host: string): string | undefined {
  const h = host.toLowerCase();
  // "www.amazon.de", "smile.amazon.de" and "m.amazon.de" are all the German marketplace.
  for (const [country, m] of Object.entries(MARKETPLACES)) if (h === m.domain || h.endsWith(`.${m.domain}`)) return country;
  return undefined;
}
