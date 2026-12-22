import { parseHTML } from "linkedom";
import type { Price, Product, ProductPage, Review, Variation } from "./types.js";

/** A product card in search results. */
export const RESULT = '[data-component-type="s-search-result"]';
/** What a served search or product page has, whatever it found. */
export const SERVED = `${RESULT}, .s-main-slot, #productTitle, #dp`;

export interface Market {
  /** "amazon.com" */
  domain: string;
  currency?: string;
}

export type PageKind = "results" | "empty" | "product" | "not_found" | "captcha" | "signin" | "unknown";

function toDoc(html: string): Document {
  return parseHTML(html).document as unknown as Document;
}

const BLOCK = /^(div|p|br|li|tr|td|th|h[1-6]|ul|ol|table|section)$/;

/** Visible text of an element: scripts and styles left out, whitespace and bidi marks collapsed. */
export function text(el: Element | null | undefined): string {
  if (!el) return "";
  let out = "";
  const walk = (node: Node): void => {
    if (node.nodeType === 3) out += node.nodeValue ?? "";
    else if (node.nodeType === 1) {
      const tag = (node as Element).localName;
      if (tag === "script" || tag === "style" || tag === "noscript" || tag === "template") return;
      for (const child of Array.from(node.childNodes)) walk(child);
      // Lines of a block are separate texts: "…Dec 23" + "Or fastest delivery…".
      if (BLOCK.test(tag)) out += " ";
    }
  };
  walk(el);
  return out.replace(/[\u200e\u200f\u202a-\u202e]/g, "").replace(/\s+/g, " ").trim();
}

function opt(s: string | null | undefined): string | undefined {
  const v = s?.replace(/\s+/g, " ").trim();
  return v ? v : undefined;
}

/**
 * "1,299.00" → 1299, "36,93" → 36.93, "1.299" → 1299: the last separator is the decimal one
 * when one or two digits follow it; with three, it groups thousands.
 */
export function parseAmount(s: string): number | undefined {
  // "$.99": cents without a leading zero.
  const cents = s.match(/^\D*?[.,](\d{1,2})(?![\d.,])/);
  if (cents) return Number(`0.${cents[1]}`);
  // A space or an apostrophe groups thousands only when exactly three digits follow it.
  const m = s.match(/\d+(?:['\u00a0\u202f ]\d{3}(?!\d))*(?:[.,]\d+)*/);
  if (!m) return undefined;
  const raw = m[0].replace(/[^\d.,]/g, "").replace(/[.,]+$/, "");
  const last = Math.max(raw.lastIndexOf("."), raw.lastIndexOf(","));
  let n: number;
  if (last >= 0 && raw.length - last - 1 <= 2) n = Number(`${raw.slice(0, last).replace(/[.,]/g, "")}.${raw.slice(last + 1)}`);
  else n = Number(raw.replace(/[.,]/g, ""));
  return Number.isFinite(n) ? n : undefined;
}

export function parsePrice(s: string | null | undefined, currency?: string): Price | undefined {
  const t = opt(s);
  if (!t || !/\d/.test(t)) return undefined;
  const price: Price = { text: t };
  const value = parseAmount(t);
  if (value !== undefined) price.value = value;
  if (currency) price.currency = currency;
  return price;
}

/** "4.6 out of 5 stars", "4,6 von 5 Sternen", "5つ星のうち4.6" → 4.6 */
export function parseRating(label: string | null | undefined): number | undefined {
  const nums = (label ?? "").match(/\d+(?:[.,]\d+)?/g)?.map((n) => Number(n.replace(",", ".")));
  if (!nums?.length) return undefined;
  // Two numbers are the rating and the scale; where the scale comes first, it is a bare 5.
  const [a, b] = nums;
  const scaleFirst = b !== undefined && a === 5 && b <= 5 && (/^\D*5\D+\d[.,]\d/.test(label ?? "") || /^\s*5\s*(つ星|yıldız)/.test(label ?? ""));
  const v = scaleFirst ? b! : a!;
  return v >= 0 && v <= 5 ? v : undefined;
}

/** "1,433 ratings", "24.223 Bewertungen", "(47,589)" → the whole number. */
export function parseCount(label: string | null | undefined): number | undefined {
  const m = (label ?? "").match(/(\d[\d.,\u00a0\u202f ]*)([KkMm]\b)?/);
  if (!m) return undefined;
  // "51.5K" is a rounded count: scale it rather than read it as 515.
  if (m[2]) {
    const n = parseAmount(m[1]!.trim());
    return n === undefined ? undefined : Math.round(n * (m[2].toLowerCase() === "k" ? 1e3 : 1e6));
  }
  const digits = m[1]!.replace(/\D/g, "");
  return digits ? Number(digits) : undefined;
}

/** The ASIN in a product link or typed as is. */
export function asinOf(input: string): string | undefined {
  const s = input.trim();
  if (/^[A-Z0-9]{10}$/i.test(s)) return s.toUpperCase();
  const m = s.match(/\/(?:dp|gp\/product|gp\/aw\/d|product-reviews)\/([A-Z0-9]{10})(?=[/?#]|$)/i);
  return m ? m[1]!.toUpperCase() : undefined;
}

/**
 * What kind of page Amazon answered with. `status` is the HTTP status of the document, when
 * known: Amazon answers 404 for a product it does not have and 503 with its "sorry" page.
 * "captcha" stands for every refusal: the captcha, the error page and the automatic browser check.
 */
export function classifyPage(url: string, html: string, d: Document = toDoc(html), status?: number): PageKind {
  if (/\/errors\/validateCaptcha|opfcaptcha/i.test(url)) return "captcha";
  if (/\/ap\/signin/.test(url)) return "signin";
  if (d.querySelector(RESULT)) return "results";
  if (d.querySelector("#productTitle, #dp")) return "product";
  if (d.querySelector('form[action*="validateCaptcha"], form[action*="/errors/"], img[src*="captcha"], input#captchacharacters')) return "captcha";
  if (status === 404 || d.querySelector('a[href*="cs_404_"]')) return "not_found";
  if (status === 503 || status === 429 || d.querySelector('a[href*="cs_503_"]')) return "captcha";
  if (d.querySelector(".s-main-slot")) return "empty";
  // The automatic browser check ("/_sec/verify"): a page of scripts with nothing to read.
  if (/\/_sec\/verify|bm-verify/.test(html)) return "captcha";
  return "unknown";
}

function priceText(el: Element | null | undefined): string | undefined {
  if (!el) return undefined;
  // The screen-reader copy is the whole price; on product pages it can be blank.
  return opt(text(el.querySelector(".a-offscreen"))) ?? opt(text(el.querySelector('[aria-hidden="true"]'))) ?? opt(text(el));
}

function struck(el: Element): boolean {
  return el.getAttribute("data-a-strike") === "true" || el.classList.contains("a-text-price");
}

function imageUrl(img: Element | null): string | undefined {
  const src = img?.getAttribute("src") ?? img?.getAttribute("data-src");
  return src && /^https?:/.test(src) ? src : undefined;
}

/** A search results card, or null for a card without a product (a banner, a video). */
export function parseCard(card: Element, market: Market): Omit<Product, "position"> | null {
  const asin = card.getAttribute("data-asin")?.trim();
  if (!asin) return null;
  const h2 = card.querySelector('[data-cy="title-recipe"] h2') ?? card.querySelector("h2");
  // The aria-label of an ad's title starts with "Sponsored Ad - "; the text inside does not.
  const title = text(h2?.querySelector("span") ?? h2) || text(h2);
  if (!title) return null;
  const sponsored =
    card.classList.contains("AdHolder") ||
    !!card.querySelector('.puis-sponsored-label-text, .s-sponsored-label-text, a[href*="/sspa/click"]');
  const product: Omit<Product, "position"> = { asin, title, url: `https://www.${market.domain}/dp/${asin}`, sponsored };

  const image = imageUrl(card.querySelector("img.s-image"));
  if (image) product.image = image;

  const priceBox = card.querySelector('[data-cy="price-recipe"]') ?? card;
  const prices = Array.from(priceBox.querySelectorAll(".a-price"));
  const price = parsePrice(priceText(prices.find((p) => !struck(p))), market.currency);
  if (price) product.price = price;
  const list = parsePrice(priceText(prices.find((p) => p.getAttribute("data-a-strike") === "true")), market.currency);
  if (list && list.value !== price?.value) product.list_price = list;

  const reviews = card.querySelector('[data-cy="reviews-block"]');
  if (reviews) {
    const labelled = Array.from(reviews.querySelectorAll("a[aria-label]"));
    const stars = labelled.find((a) => a.querySelector('[class*="a-star"]'));
    const rating = parseRating(stars?.getAttribute("aria-label") ?? text(reviews.querySelector(".a-icon-alt")));
    if (rating !== undefined) product.rating = rating;
    const counter = labelled.find((a) => a !== stars && /\d/.test(a.getAttribute("aria-label") ?? ""));
    const count = parseCount(counter?.getAttribute("aria-label"));
    if (count !== undefined) product.ratings_count = count;
    // "10K+ bought in past month", "1000+ Mal im letzten Monat gekauft": the grey row with "N+".
    // Labels like "#1 Top Rated" sit in the same block and are not purchase counts.
    const bought = Array.from(reviews.querySelectorAll(".a-row")).find(
      (row) => !row.querySelector('[class*="a-star"], a[aria-label]') && !!row.querySelector(".a-color-secondary") && /\d\s?[KkMm]?\+/.test(text(row)),
    );
    if (bought) product.bought = text(bought);
  }

  // "Amazon's Choice" is split over two spans inside one label; "Best Seller" is a single span.
  const badge = opt(text(card.querySelector(".a-badge-label"))) ?? opt(text(card.querySelector(".a-badge-text")));
  if (badge) product.badge = badge;
  if (card.querySelector(".a-icon-prime, .s-prime")) product.prime = true;
  const delivery = opt(text(card.querySelector('[data-cy="delivery-recipe"]')));
  if (delivery) product.delivery = delivery;
  const coupon = opt(text(card.querySelector(".s-coupon-unclipped, .s-coupon-clipped")));
  if (coupon) product.coupon = coupon;
  const more = opt(text(card.querySelector('[data-cy="secondary-offer-recipe"]')));
  if (more) product.more_offers = more;
  return product;
}

/**
 * The products of a search results page, in page order, each ASIN once. With `sponsored` false
 * ads are dropped first, so a product shown both as an ad and as an organic result stays.
 */
export function parseSearch(html: string, market: Market, d: Document = toDoc(html), sponsored = true): Product[] {
  const products: Product[] = [];
  const seen = new Set<string>();
  for (const card of Array.from(d.querySelectorAll(RESULT))) {
    const p = parseCard(card, market);
    if (!p || seen.has(p.asin) || (!sponsored && p.sponsored)) continue;
    seen.add(p.asin);
    products.push({ position: products.length + 1, ...p });
  }
  return products;
}

/** "1-16 of over 30,000 results for", as Amazon prints it above the results. */
export function parseTotal(d: Document): string | undefined {
  const bar = d.querySelector('[data-component-type="s-result-info-bar"]');
  if (!bar) return undefined;
  for (const span of Array.from(bar.querySelectorAll("h1 span, h2 span"))) {
    if (span.querySelector("span, a, select, input")) continue;
    const t = text(span);
    if (/\d/.test(t) && t.length < 120) return t;
  }
  return undefined;
}

/** Path and query of the next page of results, or undefined on the last one. */
export function nextPageHref(d: Document): string | undefined {
  const a = d.querySelector("a.s-pagination-next");
  if (!a || a.classList.contains("s-pagination-disabled")) return undefined;
  return a.getAttribute("href") ?? undefined;
}

/** The JSON value that follows `"key" :` in a page's inline scripts. */
function inlineJson(html: string, key: string): unknown {
  const at = html.search(new RegExp(`"${key}"\\s*:\\s*[\\[{]`));
  if (at < 0) return undefined;
  const start = at + html.slice(at).search(/[[{]/);
  let depth = 0;
  let quoted = false;
  for (let i = start; i < html.length && i < start + 400_000; i++) {
    const c = html[i];
    if (quoted) {
      if (c === "\\") i++;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === "{" || c === "[") depth++;
    else if ((c === "}" || c === "]") && --depth === 0) {
      try {
        return JSON.parse(html.slice(start, i + 1));
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

function parseVariations(html: string, asin: string): Variation[] {
  const byAsin = inlineJson(html, "dimensionValuesDisplayData");
  if (!byAsin || typeof byAsin !== "object" || Array.isArray(byAsin)) return [];
  const labels = inlineJson(html, "variationDisplayLabels");
  const dims = inlineJson(html, "dimensions");
  const labelOf = labels && typeof labels === "object" ? (labels as Record<string, unknown>) : {};
  const keys = Array.isArray(dims) && dims.every((x) => typeof x === "string") ? (dims as string[]) : Object.keys(labelOf);
  const out: Variation[] = [];
  for (const [id, vals] of Object.entries(byAsin as Record<string, unknown>)) {
    if (!/^[A-Z0-9]{10}$/.test(id) || !Array.isArray(vals)) continue;
    const values: Record<string, string> = {};
    vals.forEach((v, i) => {
      const key = keys[i];
      const name = (key !== undefined && typeof labelOf[key] === "string" ? (labelOf[key] as string) : key) ?? `option_${i + 1}`;
      values[name] = String(v);
    });
    out.push({ asin: id, values, selected: id === asin });
  }
  return out;
}

// "Visit the X Store", "Brand: X" and the same in the languages of the larger marketplaces.
const BYLINE: RegExp[] = [
  /^Visit the (.+) Store$/i,
  /^Besuche? den (.+)-Store$/i,
  /^Visiter la boutique (.+)$/i,
  /^Visita la tienda de (.+)$/i,
  /^Visita lo Store di (.+)$/i,
  /^Bezoek de (.+)-winkel$/i,
  /^[^:：]{2,12}\s*[:：]\s*(.+)$/,
];

function parseBrand(byline: string): string | undefined {
  for (const re of BYLINE) {
    const m = byline.match(re);
    if (m) return m[1]!.trim();
  }
  return opt(byline);
}

function table(rows: Element[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const row of rows) {
    // The rating and best-sellers rows hold widgets, not a value; they have fields of their own.
    if (row.querySelector('#averageCustomerReviews, [class*="a-star"], a[href*="/gp/bestsellers/"], a[href*="/bestsellers/"]')) continue;
    const cells = Array.from(row.querySelectorAll("th, td"));
    if (cells.length < 2) continue;
    const key = text(cells[0]).replace(/\s*[:：]$/, "");
    const value = text(cells[1]!.querySelector(".a-truncate-full")) || text(cells[1]);
    if (key && value && !Object.hasOwn(out, key)) out[key] = value;
  }
  return out;
}

function parseRanks(d: Document): ProductPage["best_sellers_rank"] {
  const out: ProductPage["best_sellers_rank"] = [];
  const seen = new Set<string>();
  for (const a of Array.from(d.querySelectorAll('a[href*="/gp/bestsellers/"]'))) {
    if (!a.closest("table, #detailBulletsWrapper_feature_div, #detailBullets_feature_div")) continue;
    // "#137 in Electronics (See Top 100 in Electronics)", "Nr. 2.223 in In-Ear-Ohrhörer"
    const line = text(a.parentElement).replace(/\s*[(（][^)）]*[)）]\s*/g, " ").trim();
    const m = line.match(/(\d[\d.,\u00a0 ]*)\s+\S+\s+(.+)$/);
    if (!m) continue;
    const rank = parseCount(m[1]);
    const category = m[2]!.trim();
    if (rank === undefined || !category || seen.has(category)) continue;
    seen.add(category);
    out.push({ rank, category });
  }
  return out;
}

function parseBreakdown(d: Document): Record<string, number> | undefined {
  const out: Record<string, number> = {};
  const meters = Array.from(d.querySelectorAll("#histogramTable [aria-valuenow]"));
  if (meters.length === 5) {
    meters.forEach((m, i) => (out[String(5 - i)] = Number(m.getAttribute("aria-valuenow"))));
  } else {
    // Five links or buttons in a row, from 5 stars down: "5 stars represent 84% of ratings",
    // "84 Prozent der Bewertungen haben 5 Sterne".
    const rows = Array.from(d.querySelectorAll("a[aria-label], button[aria-label]"))
      .map((a) => (a.getAttribute("aria-label") ?? "").match(/\d+/g)?.map(Number) ?? [])
      .filter((n) => n.length === 2);
    const fits = (at: number) => [0, 1, 2, 3, 4].every((i) => rows[at + i]?.includes(5 - i));
    const at = rows.findIndex((_, i) => fits(i));
    if (at < 0) return undefined;
    rows.slice(at, at + 5).forEach((n, i) => (out[String(5 - i)] = n[0] === 5 - i ? n[1]! : n[0]!));
  }
  return Object.values(out).every((v) => Number.isFinite(v) && v >= 0 && v <= 100) ? out : undefined;
}

export function parseReview(el: Element): Review | null {
  const id = el.getAttribute("id")?.trim();
  if (!id) return null;
  const body =
    el.querySelector('[data-hook="reviewRichContentContainer"]') ??
    el.querySelector('[data-hook="review-collapsed"]') ??
    el.querySelector('[data-hook="review-body"]') ??
    el.querySelector('[data-hook="reviewText"]');
  const paragraphs = body ? Array.from(body.querySelectorAll("p")).map((p) => text(p)).filter(Boolean) : [];
  const review: Review = {
    id,
    verified: !!el.querySelector('[data-hook^="avp-badge"]'),
    text: paragraphs.length ? paragraphs.join("\n") : text(body),
  };
  const titleEl = el.querySelector('[data-hook="reviewTitle"]') ?? el.querySelector('[data-hook="review-title"]');
  let title = text(titleEl);
  const alt = text(titleEl?.querySelector(".a-icon-alt"));
  if (alt && title.startsWith(alt)) title = title.slice(alt.length).trim();
  if (title) review.title = title;
  const star = el.querySelector('[data-hook$="review-star-rating"]');
  const cls = `${star?.getAttribute("class") ?? ""} ${star?.querySelector("i")?.getAttribute("class") ?? ""}`.match(/a-star-(\d)/);
  const rating = cls ? Number(cls[1]) : parseRating(text(star));
  if (rating !== undefined) review.rating = rating;
  const author = opt(text(el.querySelector(".a-profile-name")));
  if (author) review.author = author;
  const date = opt(text(el.querySelector('[data-hook="review-date"]')));
  if (date) review.date = date;
  const variant = opt(text(el.querySelector('[data-hook="format-strip"]')));
  if (variant) review.variant = variant;
  const helpful = opt(text(el.querySelector('[data-hook="helpful-vote-statement"]')));
  if (helpful) review.helpful = helpful;
  return review;
}

// Where the product's own price is, best first (the page repeats some of these ids).
const PRICE_BOXES = ["#corePriceDisplay_desktop_feature_div", "#apex_desktop", "#corePrice_desktop", "#corePrice_feature_div"];

/** A product page. `asin` is the one asked for, used when the page does not name its own. */
export function parseProduct(html: string, market: Market, asin?: string, d: Document = toDoc(html)): ProductPage | null {
  const title = text(d.querySelector("#productTitle"));
  if (!title) return null;
  const canonical = d.querySelector('link[rel="canonical"]')?.getAttribute("href") ?? "";
  const id =
    d.querySelector("input#ASIN")?.getAttribute("value")?.trim() || asinOf(canonical) || asin || "";
  const page: ProductPage = {
    asin: id,
    url: `https://www.${market.domain}/dp/${id}`,
    title,
    in_stock: !!d.querySelector("#add-to-cart-button, #buy-now-button"),
    categories: Array.from(d.querySelectorAll("#wayfinding-breadcrumbs_feature_div li a")).map((a) => text(a)).filter(Boolean),
    features: Array.from(d.querySelectorAll("#feature-bullets li:not(.aok-hidden) span.a-list-item")).map((s) => text(s)).filter(Boolean),
    overview: table(Array.from(d.querySelectorAll("#productOverview_feature_div tr"))),
    specs: table(Array.from(d.querySelectorAll("#prodDetails tr, .prodDetTable tr, #technicalSpecifications_feature_div tr"))),
    best_sellers_rank: parseRanks(d),
    images: [],
    variations: parseVariations(html, id),
    reviews: [],
    reviews_hidden: false,
  };
  const parent = html.match(/"parentAsin"\s*:\s*"([A-Z0-9]{10})"/)?.[1];
  if (parent) page.parent_asin = parent;
  const byline = text(d.querySelector("#bylineInfo"));
  const brand = byline ? parseBrand(byline) : undefined;
  if (brand) page.brand = brand;

  // "Key : value" bullets, the layout some categories use instead of the tables.
  for (const li of Array.from(d.querySelectorAll("#detailBullets_feature_div li"))) {
    if (li.querySelector('a[href*="/gp/bestsellers/"], [class*="a-star"]')) continue;
    const spans = Array.from(li.querySelectorAll("span.a-list-item > span"));
    if (spans.length < 2) continue;
    const key = text(spans[0]).replace(/\s*[:：]\s*$/, "").trim();
    const value = text(spans[1]);
    if (key && value && !Object.hasOwn(page.specs, key)) page.specs[key] = value;
  }

  for (const box of PRICE_BOXES.flatMap((sel) => Array.from(d.querySelectorAll(sel)))) {
    const prices = Array.from(box.querySelectorAll(".a-price"));
    const pay = box.querySelector(".a-price.priceToPay") ?? prices.find((p) => !struck(p));
    const price = parsePrice(priceText(pay), market.currency);
    if (!price) continue;
    page.price = price;
    const list = parsePrice(priceText(box.querySelector('[data-a-strike="true"]')), market.currency);
    if (list && list.value !== price.value) page.list_price = list;
    const discount = opt(text(box.querySelector(".savingsPercentage")));
    if (discount) page.discount = discount;
    break;
  }

  const availability =
    opt(text(d.querySelector("#availability span"))) ?? opt(text(d.querySelector("#availability"))) ?? opt(text(d.querySelector("#outOfStock span")));
  if (availability) page.availability = availability;
  const rating = parseRating(d.querySelector("#acrPopover")?.getAttribute("title") ?? text(d.querySelector("#averageCustomerReviews .a-icon-alt")));
  if (rating !== undefined) page.rating = rating;
  const counter = d.querySelector("#acrCustomerReviewText");
  const count = parseCount(counter?.getAttribute("aria-label") ?? text(counter));
  if (count !== undefined) page.ratings_count = count;
  const breakdown = parseBreakdown(d);
  if (breakdown) page.rating_breakdown = breakdown;
  const bought = opt(text(d.querySelector("#social-proofing-faceout-title-tk_bought")));
  if (bought) page.bought = bought;
  const offer = (name: string) => opt(text(d.querySelector(`[offer-display-feature-name="${name}"] .offer-display-feature-text-message`)));
  const seller = opt(text(d.querySelector("#sellerProfileTriggerId"))) ?? offer("desktop-merchant-info");
  if (seller) page.seller = seller;
  const ships = offer("desktop-fulfiller-info");
  if (ships) page.ships_from = ships;
  const delivery = opt(text(d.querySelector("#mir-layout-DELIVERY_BLOCK-slot-PRIMARY_DELIVERY_MESSAGE_LARGE")));
  if (delivery) page.delivery = delivery;

  const images = new Set<string>();
  for (const m of html.matchAll(/"hiRes"\s*:\s*"(https:[^"\\]+)"/g)) images.add(m[1]!);
  if (!images.size) {
    const landing = d.querySelector("#landingImage");
    const src = landing?.getAttribute("data-old-hires") || landing?.getAttribute("src");
    if (src && /^https?:/.test(src)) images.add(src);
  }
  page.images = [...images];

  const seen = new Set<string>();
  for (const el of Array.from(d.querySelectorAll('[data-hook="review"]'))) {
    const r = parseReview(el);
    if (!r || seen.has(r.id) || !(r.text || r.title)) continue;
    seen.add(r.id);
    page.reviews.push(r);
  }
  page.reviews_hidden =
    page.reviews.length === 0 && !!d.querySelector('#customerReviews a[href*="/ap/signin"], #customer-reviews_feature_div a[href*="/ap/signin"]');
  return page;
}
