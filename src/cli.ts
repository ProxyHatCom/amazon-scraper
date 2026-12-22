#!/usr/bin/env node
import { writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { asinOf } from "./parse.js";
import { closeBrowsers, getProduct, searchProducts } from "./scrape.js";
import type { Product, ProductPage, ProductResult, SearchResult } from "./types.js";
import { VERSION } from "./version.js";

const HELP = `amazon-product-scraper ${VERSION} — Amazon search results and product pages as JSON, from a real Chrome.

Usage:
  amazon-product-scraper "<query>" [options]         search
  amazon-product-scraper <ASIN or product link>      one product page

Options:
  --country <cc>   marketplace and country of the exit IP: us, gb, de, fr, it,
                   es, ca, jp, in, au ...                                default us
  --limit <n>      most products to return, 1-200                        default 20
  --details        search: also open each product's page (price box, seller,
                   specs, images, variations, on-page reviews)
  --no-sponsored   search: leave out ads
  --search         treat the argument as a query even if it looks like an ASIN
  --json           print JSON (default: a readable list)
  --csv <file>     search: also write the products to a CSV file
  -h, --help       this help

Examples:
  amazon-product-scraper "wireless earbuds" --limit 10
  amazon-product-scraper "mechanical keyboard" --country gb --limit 5 --details --json > keyboards.json
  amazon-product-scraper B0D1XD1ZV3 --country de --json

Proxy (needed in practice: Amazon shows a captcha to most datacenter IPs):
  PROXYHAT_USERNAME + PROXYHAT_PASSWORD   or   PROXYHAT_API_KEY
  PROXY_URL=http://user:pass@host:port    any other HTTP proxy
Get residential IPs in 150+ countries: https://proxyhat.com/?ref=amazon-scraper
`;

function clip(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s;
}

function stars(rating: number | undefined, count: number | undefined): string {
  return rating !== undefined ? `★ ${rating}${count !== undefined ? ` (${count.toLocaleString("en-US")})` : ""}` : "";
}

function pageLines(d: ProductPage): string[] {
  const out: string[] = [];
  const sold = [d.seller && `sold by ${d.seller}`, d.ships_from && `ships from ${d.ships_from}`, d.availability].filter(Boolean).join(" · ");
  if (sold) out.push(sold);
  const rank = d.best_sellers_rank[0];
  const facts = [
    rank && `#${rank.rank.toLocaleString("en-US")} in ${rank.category}`,
    d.images.length && `${d.images.length} images`,
    d.variations.length && `${d.variations.length} variations`,
    Object.keys(d.specs).length && `${Object.keys(d.specs).length} specs`,
  ].filter(Boolean).join(" · ");
  if (facts) out.push(facts);
  if (d.reviews_hidden) out.push("reviews: Amazon asks to sign in to read them here");
  else if (d.reviews.length) {
    const r = d.reviews[0]!;
    out.push(`${d.reviews.length} reviews on the page · “${clip(r.title ?? r.text, 80)}”`);
  }
  return out;
}

function printSearch(r: SearchResult): void {
  const out: string[] = [];
  out.push(`${r.marketplace || "Amazon"} · "${r.query}" · ${r.status} · ${(r.elapsed_ms / 1000).toFixed(1)}s · ${r.products.length} products`);
  if (r.error) out.push(`\nError: ${r.error}`);
  for (const p of r.products) {
    out.push(`\n${String(p.position).padStart(2)}. ${clip(p.title, 110)}`);
    const price = p.price ? `${p.price.text}${p.list_price ? ` (was ${p.list_price.text})` : ""}` : "";
    const line = [price, stars(p.rating, p.ratings_count), p.badge, p.sponsored && "sponsored", p.asin].filter(Boolean).join(" · ");
    out.push(`    ${line}`);
    const extra = [p.bought, p.delivery && clip(p.delivery, 70)].filter(Boolean).join(" · ");
    if (extra) out.push(`    ${extra}`);
    if (p.details) for (const l of pageLines(p.details)) out.push(`    ${l}`);
  }
  if (r.products.some((p) => p.details)) out.push("\nSpecs, images, variations and review texts are in --json.");
  console.log(out.join("\n"));
}

function printProduct(r: ProductResult): void {
  const out: string[] = [`${r.marketplace || "Amazon"} · ${r.asin} · ${r.status} · ${(r.elapsed_ms / 1000).toFixed(1)}s`];
  if (r.error) out.push(`\nError: ${r.error}`);
  if (r.status === "not_found") out.push(`\nAmazon has no product ${r.asin} on ${r.marketplace}.`);
  const p = r.product;
  if (p) {
    out.push(`\n${p.title}`);
    const price = p.price ? `${p.price.text}${p.list_price ? ` (was ${p.list_price.text}${p.discount ? `, ${p.discount}` : ""})` : ""}` : "";
    const line = [price, stars(p.rating, p.ratings_count), p.brand, p.bought].filter(Boolean).join(" · ");
    if (line) out.push(line);
    for (const l of pageLines(p)) out.push(l);
    if (p.categories.length) out.push(p.categories.join(" › "));
    for (const f of p.features.slice(0, 5)) out.push(`  • ${clip(f, 110)}`);
    for (const rv of p.reviews.slice(0, 3)) out.push(`  ${rv.rating ?? "?"}★ ${rv.author ?? ""}: ${clip(rv.text || rv.title || "", 100)}`);
    out.push("\nEverything else is in --json.");
  }
  console.log(out.join("\n"));
}

const CSV_COLUMNS = [
  "position", "asin", "title", "url", "price", "currency", "list_price", "rating", "ratings_count", "bought", "badge",
  "sponsored", "delivery", "coupon", "image", "brand", "seller", "ships_from", "availability", "best_sellers_rank",
  "best_sellers_category", "reviews_on_page",
] as const;

function row(p: Product): Record<string, unknown> {
  const d = p.details;
  const price = d?.price ?? p.price;
  const list = d?.list_price ?? p.list_price;
  return {
    ...p,
    price: price?.value ?? price?.text,
    currency: price?.currency,
    list_price: list?.value ?? list?.text,
    brand: d?.brand,
    seller: d?.seller,
    ships_from: d?.ships_from,
    availability: d?.availability,
    best_sellers_rank: d?.best_sellers_rank[0]?.rank,
    best_sellers_category: d?.best_sellers_rank[0]?.category,
    reviews_on_page: d?.reviews.length,
  };
}

function toCsv(r: SearchResult): string {
  const cell = (v: unknown) => {
    if (v === undefined || v === null) return "";
    if (typeof v === "number" || typeof v === "boolean") return String(v);
    let s = String(v);
    // Text that a spreadsheet would run as a formula ("=HYPERLINK(…)" in a title) is kept as text.
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const rows = r.products.map((p) => {
    const o = row(p);
    return CSV_COLUMNS.map((c) => cell(o[c])).join(",");
  });
  return `${[CSV_COLUMNS.join(","), ...rows].join("\n")}\n`;
}

/** An ASIN as Amazon writes it (B0 + 8, or an ISBN-10), or a product link: not a search query. */
function looksLikeProduct(arg: string): boolean {
  if (/^(B0[A-Z0-9]{8}|\d{9}[\dX])$/i.test(arg)) return true;
  if (!/^https?:\/\//i.test(arg)) return false;
  try {
    return /(^|\.)amazon\.[a-z.]+$/i.test(new URL(arg).hostname) && asinOf(arg) !== undefined;
  } catch {
    return false;
  }
}

// Ctrl-C: close Chrome and remove its temporary profile before leaving.
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.once(signal, () => {
    void closeBrowsers().finally(() => process.exit(130));
  });

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      country: { type: "string" },
      limit: { type: "string" },
      details: { type: "boolean" },
      "no-sponsored": { type: "boolean" },
      search: { type: "boolean" },
      json: { type: "boolean" },
      csv: { type: "string" },
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "v" },
    },
  });
  if (values.version) return console.log(VERSION), 0;
  if (values.help || positionals.length === 0) return console.log(HELP), values.help ? 0 : 1;
  const limit = values.limit === undefined ? undefined : Number(values.limit);
  if (limit !== undefined && !(Number.isInteger(limit) && limit >= 1 && limit <= 200)) {
    console.error("--limit must be a whole number from 1 to 200");
    return 1;
  }
  const tty = process.stderr.isTTY || !!process.env.AMAZON_SCRAPER_DEBUG;
  const log = (m: string) => tty && console.error(`· ${m}`);
  const code = (status: string) => (status === "ok" || status === "empty" ? 0 : status === "blocked" ? 2 : status === "not_found" ? 3 : 1);
  try {
    if (!values.search && positionals.length === 1 && looksLikeProduct(positionals[0]!)) {
      for (const o of ["limit", "details", "no-sponsored", "csv"] as const)
        if (values[o] !== undefined) console.error(`--${o} applies to a search and is ignored for a product.`);
      const result = await getProduct(positionals[0]!, { country: values.country, log });
      if (values.json) console.log(JSON.stringify(result, null, 2));
      else printProduct(result);
      return code(result.status);
    }
    const result = await searchProducts(positionals.join(" "), {
      country: values.country,
      limit,
      details: values.details,
      sponsored: !values["no-sponsored"],
      log,
    });
    if (values.json) console.log(JSON.stringify(result, null, 2));
    else printSearch(result);
    // The byte order mark makes Excel read the file as UTF-8.
    if (values.csv && (result.status === "ok" || result.status === "empty")) writeFileSync(values.csv, `\uFEFF${toCsv(result)}`);
    return code(result.status);
  } finally {
    await closeBrowsers();
  }
}

// Set the exit code rather than calling process.exit(): that can cut off output still being
// written to a pipe. The browsers are closed by then, so the process ends on its own.
main().then(
  (code) => {
    process.exitCode = code;
  },
  (err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  },
);
