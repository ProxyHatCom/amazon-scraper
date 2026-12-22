import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ExitPool, exitProxy, newSessionId, probeProxy, type Exit, type PoolOptions } from "google-serp-api";
import { parseHTML } from "linkedom";
import { countryOfHost, marketplaceOf, normalizeCountry, type Marketplace } from "./markets.js";
import { asinOf, classifyPage, nextPageHref, parseProduct, parseSearch, parseTotal, type PageKind } from "./parse.js";
import type { Product, ProductResult, SearchResult } from "./types.js";

export interface CommonOptions {
  /**
   * Two-letter country: picks the marketplace (us → amazon.com, de → amazon.de …) and the
   * country of the exit IP, so prices and delivery are the ones a local shopper sees. Default "us".
   */
  country?: string;
  /** Overall time budget. Default: 60 s for the first page, then 10 s per further page opened. */
  timeoutMs?: number;
  /** Browsers (exit IPs) to try before giving up. Default 8 with a proxy, 1 without. */
  maxExits?: number;
  /** Browser pool to reuse between calls; by default one shared pool, closed by `closeBrowsers()`. */
  pool?: ExitPool;
  /** Progress lines, e.g. `console.error`. */
  log?: (message: string) => void;
}

export interface SearchOptions extends CommonOptions {
  /** Most products to return. Default 20, up to 200 (Amazon prints about 22 per page). */
  limit?: number;
  /**
   * Open product pages for the price box, seller, specs, images, variations and on-page reviews:
   * `true` for all returned products, a number for the first N. One more page (about 2–5 s and
   * 0.4–0.6 MB of traffic) per product. Default off.
   */
  details?: boolean | number;
  /** Keep ads ("Sponsored" cards) among the products. Default true; they carry `sponsored: true`. */
  sponsored?: boolean;
}

export type ProductOptions = CommonOptions;

let shared: ExitPool | undefined;

/** The pool calls use when none is given. */
export function defaultPool(opts?: PoolOptions): ExitPool {
  shared ??= new ExitPool(opts);
  return shared;
}

/** Close the browsers of the shared pool, so the process can exit. */
export async function closeBrowsers(): Promise<void> {
  const p = shared;
  shared = undefined;
  await p?.close();
}

/** The search URL for a query on a country's marketplace. */
export function searchUrl(query: string, country = "us"): string {
  const m = marketplaceOf(normalizeCountry(country));
  if (!m) throw new Error(`No Amazon marketplace for country "${country}".`);
  const q = encodeURIComponent(query.trim()).replace(/%20/g, "+");
  return `https://www.${m.domain}/s?k=${q}`;
}

/** The product page URL of an ASIN on a country's marketplace. */
export function productUrl(asin: string, country = "us"): string {
  const m = marketplaceOf(normalizeCountry(country));
  if (!m) throw new Error(`No Amazon marketplace for country "${country}".`);
  return `https://www.${m.domain}/dp/${asin}`;
}

const AMAZON_HOST = /(^|\.)amazon\.[a-z.]+$/;

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

const prepared = new WeakSet<Exit>();
const lastStatus = new WeakMap<Exit, number>();

/**
 * On Amazon, load the HTML document and nothing else: search results, product data and reviews
 * are all in it, and the scripts, styles and widgets around it are four fifths of the traffic.
 */
async function prepare(exit: Exit): Promise<void> {
  if (prepared.has(exit)) return;
  prepared.add(exit);
  const page = exit.page;
  page.on("response", (res) => {
    try {
      const req = res.request();
      if (req.isNavigationRequest() && req.frame() === page.mainFrame()) lastStatus.set(exit, res.status());
    } catch {
      // A response of a frame that is gone.
    }
  });
  await page.route("**/*", (route) => {
    let keep = true;
    try {
      const req = route.request();
      const main = req.resourceType() === "document" && req.frame() === page.mainFrame();
      // Pages of other sites opened in a pool shared with other tools load as usual.
      keep = main || !AMAZON_HOST.test(hostOf(page.url()));
    } catch {
      keep = false;
    }
    return (keep ? route.continue() : route.abort()).catch(() => {});
  });
}

/** AMAZON_SCRAPER_DEBUG=<dir>: save each page read, to turn into a test fixture when a field goes missing. */
function dump(name: string, html: string): void {
  const dir = process.env.AMAZON_SCRAPER_DEBUG;
  if (!dir || dir === "1") return;
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${name}.html`), html);
  } catch {
    // A debug dump that cannot be written must not fail the request.
  }
}

/** A wait of at most `ms`, cut to the time left before `deadline` (never 0: that means "no limit"). */
function within(deadline: number, ms: number): number {
  return Math.max(1, Math.min(ms, deadline - Date.now()));
}

function detailsCount(d: SearchOptions["details"], limit: number): number {
  if (d === true) return limit;
  if (typeof d === "number" && Number.isFinite(d)) return Math.max(0, Math.min(Math.floor(d), limit));
  return 0;
}

interface Served {
  kind: Extract<PageKind, "results" | "empty" | "product" | "not_found">;
  url: string;
  html: string;
  d: Document;
}

/**
 * One visitor: a browser on one residential IP, kept for as long as Amazon serves it. A captcha,
 * an error page or a broken tunnel retires it, and the same URL is asked again from a fresh IP.
 */
class Session {
  exits = 0;
  refused = 0;
  lastError = "";
  private exit: Exit | undefined;
  private served = false;
  private unknown = 0;
  private probed = false;
  private stopped = false;

  constructor(
    private pool: ExitPool,
    private country: string,
    public deadline: number,
    private maxExits: number,
    private hasProxy: boolean,
    private log: (m: string) => void,
  ) {}

  private async retire(): Promise<void> {
    const exit = this.exit;
    this.exit = undefined;
    this.served = false;
    if (exit) await this.pool.release(exit, false);
  }

  /** Give the browser back to the pool: kept warm if Amazon served it. */
  async close(): Promise<void> {
    const exit = this.exit;
    this.exit = undefined;
    if (exit) await this.pool.release(exit, this.served);
  }

  /** The page at `url`, or null when no IP within the budget got it (see `lastError`). */
  async get(url: string, name: string): Promise<Served | null> {
    while (!this.stopped && Date.now() < this.deadline) {
      try {
        if (!this.exit) {
          if (this.exits >= this.maxExits) return null;
          this.exits++;
          this.exit = await this.pool.acquire(this.country, this.deadline);
          if (Date.now() >= this.deadline) break;
          await prepare(this.exit);
        }
        const exit = this.exit;
        lastStatus.delete(exit);
        const final = await exit.open(url, { timeoutMs: within(this.deadline, 45_000) });
        const html = await exit.page.content();
        dump(`${name}-${Date.now()}`, html);
        const d = parseHTML(html).document as unknown as Document;
        const kind = classifyPage(final, html, d, lastStatus.get(exit));
        if (kind === "results" || kind === "empty" || kind === "product" || kind === "not_found") {
          this.served = true;
          return { kind, url: final, html, d };
        }
        if (kind === "captcha" || kind === "signin") {
          this.refused++;
          this.lastError = kind === "captcha" ? "Amazon answered with a captcha, a browser check or an error page." : "Amazon asked to sign in.";
          this.log(`exit ${this.exits}: refused (${kind}), trying a fresh IP`);
        } else {
          // Three pages nobody recognises mean Amazon changed its markup, not a bad IP.
          this.lastError = `Amazon returned a page this tool does not recognise (${final}). Run with AMAZON_SCRAPER_DEBUG=/some/dir to save it.`;
          this.log(`exit ${this.exits}: unrecognised page`);
          if (++this.unknown >= 3) this.stopped = true;
        }
        await this.retire();
      } catch (err) {
        this.lastError = err instanceof Error ? err.message.split("\n")[0]! : String(err);
        this.log(`exit ${this.exits}: ${this.lastError}`);
        await this.retire();
        if (/No display|Xvfb|Executable doesn't exist|browserType\.launch/i.test(this.lastError)) this.stopped = true;
        else if (/ERR_TUNNEL_CONNECTION_FAILED|ERR_INVALID_AUTH_CREDENTIALS|ERR_PROXY_AUTH|\b40[27]\b/.test(this.lastError)) await this.probe();
      }
    }
    return null;
  }

  /**
   * Chrome hides why the gateway refused the tunnel. Out of traffic or a wrong password does not
   * change with the next IP: ask the gateway once and stop if that is the reason.
   */
  private async probe(): Promise<void> {
    this.pool.forgetProxySource();
    const left = this.deadline - Date.now();
    if (!this.hasProxy || this.probed || left <= 1_000) return;
    const fresh = await this.pool.proxySource().catch(() => null);
    if (!fresh) return;
    this.probed = true;
    const code = await probeProxy(exitProxy(fresh, this.country, newSessionId(), this.pool.opts.env)!, Math.min(8_000, left));
    if (code !== 402 && code !== 407) return;
    this.lastError =
      code === 402
        ? "The proxy answered 402: this sub-user has no traffic left. Add traffic in the ProxyHat dashboard or use another sub-user (PROXYHAT_SUBUSER)."
        : "The proxy answered 407: the proxy username or password is wrong.";
    this.stopped = true;
  }

  /** Why nothing was served: the status and message for the result. */
  failure(): { status: "blocked" | "error"; error: string } {
    const hint = /Executable doesn't exist/i.test(this.lastError)
      ? " No Chrome found: install Google Chrome, or run `npx patchright install chrome`."
      : this.hasProxy
        ? ""
        : " No proxy is configured, so every try comes from this machine's IP; set PROXYHAT_USERNAME/PROXYHAT_PASSWORD or PROXY_URL.";
    const blocked = this.refused > 0 && this.refused === this.exits;
    let error = this.lastError || "Timed out.";
    if (blocked && this.hasProxy && this.refused > 1)
      error = `Amazon answered with a captcha, a browser check or an error page on ${this.refused} IPs in a row. Try again in a few minutes.`;
    return { status: blocked ? "blocked" : "error", error: `${error}${hint}` };
  }
}

async function start(opts: CommonOptions, country: string, budget: number): Promise<Session | string> {
  const pool = opts.pool ?? defaultPool();
  // The budget runs from here: resolving the proxy (a network call with an API key) is part of it.
  const deadline = Date.now() + budget;
  let source;
  try {
    source = await pool.proxySource();
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
  // Amazon serves about two residential IPs in three at once and answers the rest with a browser
  // check (2 KB and a few seconds each); this tool does not sit it out, it takes the next IP.
  const maxExits = Math.max(1, Math.floor(opts.maxExits ?? (source ? 8 : 1)));
  return new Session(pool, country, deadline, maxExits, !!source, opts.log ?? (() => {}));
}

/** Search Amazon and return the products it lists, optionally with each product's page. */
export async function searchProducts(query: string, opts: SearchOptions = {}): Promise<SearchResult> {
  const started = Date.now();
  const country = normalizeCountry(opts.country);
  const market = marketplaceOf(country);
  const limit = Number.isFinite(opts.limit) ? Math.max(1, Math.min(Math.floor(opts.limit!), 200)) : 20;
  const nDetails = detailsCount(opts.details, limit);
  const log = opts.log ?? (() => {});
  const base = { query, country, marketplace: market?.domain ?? "", search_url: "", products: [] as Product[], end_of_results: false };
  const finish = (r: Partial<SearchResult> & Pick<SearchResult, "status" | "exits">): SearchResult => ({
    ...base,
    ...r,
    elapsed_ms: Date.now() - started,
  });

  if (!query.trim()) return finish({ status: "error", exits: 0, error: "Empty query." });
  if (!market) return finish({ status: "error", exits: 0, error: unknownCountry(country) });
  base.search_url = searchUrl(query, country);

  // Captchas can take most of a minute; paging and details get their time once a page is served.
  const work = (Math.ceil(limit / 16) - 1 + nDetails) * 10_000;
  const timeoutMs = Number.isFinite(opts.timeoutMs) ? opts.timeoutMs : undefined;
  const session = await start(opts, country, timeoutMs ?? 60_000 + work);
  if (typeof session === "string") return finish({ status: "error", exits: 0, error: session });

  try {
    const first = await session.get(base.search_url, "search");
    if (!first) return finish({ ...session.failure(), exits: session.exits });
    if (first.kind === "empty") {
      log(`exit ${session.exits}: served, Amazon found no products`);
      return finish({ status: "empty", exits: session.exits, end_of_results: true });
    }
    if (first.kind !== "results")
      return finish({ status: "error", exits: session.exits, error: `Amazon answered the search with another page (${first.url}).` });
    if (timeoutMs === undefined) session.deadline = Math.max(session.deadline, Date.now() + work + 5_000);

    const seen = new Set<string>();
    const products: Product[] = [];
    const add = (page: Served) => {
      for (const p of parseSearch(page.html, market, page.d, opts.sponsored !== false)) {
        if (seen.has(p.asin)) continue;
        seen.add(p.asin);
        products.push({ ...p, position: products.length + 1 });
      }
    };
    add(first);
    const total = parseTotal(first.d);
    let next = nextPageHref(first.d);
    let pageUrl = first.url;
    log(`exit ${session.exits}: served, ${products.length} products`);
    for (let n = 2; products.length < limit && next && Date.now() < session.deadline - 3_000; n++) {
      const page = await session.get(new URL(next, pageUrl).href, `search-p${n}`);
      if (!page || page.kind !== "results") {
        log(`page ${n}: ${page ? "no products" : session.lastError || "out of time"}`);
        next = page ? undefined : next;
        break;
      }
      const before = products.length;
      add(page);
      pageUrl = page.url;
      next = nextPageHref(page.d);
      log(`page ${n}: ${products.length} products`);
      if (products.length === before) break;
    }
    const end_of_results = !next && products.length <= limit;
    const out = products.slice(0, limit);

    for (const product of out.slice(0, nDetails)) {
      if (Date.now() > session.deadline - 3_000) {
        log("details: out of time, the rest are without details");
        break;
      }
      const t0 = Date.now();
      const page = await session.get(product.url, `product-${product.asin}`);
      if (!page) {
        log(`details: stopped at ${product.asin} (${session.lastError || "out of time"})`);
        break;
      }
      const details = page.kind === "product" ? parseProduct(page.html, market, product.asin, page.d) : null;
      if (details) product.details = details;
      log(`details ${product.position}: ${details ? `${details.reviews.length} reviews, ${((Date.now() - t0) / 1000).toFixed(1)}s` : `no product page (${page.kind})`}`);
    }
    const result: Partial<SearchResult> & Pick<SearchResult, "status" | "exits"> = {
      status: out.length ? "ok" : "empty",
      exits: session.exits,
      products: out,
      end_of_results,
    };
    if (total) result.total = total;
    return finish(result);
  } finally {
    await session.close();
  }
}

function unknownCountry(country: string): string {
  return /^[a-z]{2}$/.test(country)
    ? `Amazon has no marketplace for country "${country}". Use one of: us, gb, de, fr, it, es, nl, be, ie, se, pl, tr, ca, mx, br, jp, in, au, sg, ae, sa, eg.`
    : `Bad country "${country}": use a two-letter code such as us, gb, de.`;
}

/** A product page by ASIN or by its Amazon link. */
export async function getProduct(asinOrUrl: string, opts: ProductOptions = {}): Promise<ProductResult> {
  const started = Date.now();
  const input = asinOrUrl.trim();
  const isUrl = /^https?:\/\//i.test(input);
  const fromUrl = isUrl ? countryOfHost(hostOf(input)) : undefined;
  const country = normalizeCountry(opts.country ?? fromUrl);
  const market: Marketplace | undefined = marketplaceOf(country);
  const asin = asinOf(input) ?? "";
  const base = { asin, country, marketplace: market?.domain ?? "", url: asin && market ? `https://www.${market.domain}/dp/${asin}` : "" };
  const finish = (r: Partial<ProductResult> & Pick<ProductResult, "status" | "exits">): ProductResult => ({
    ...base,
    ...r,
    elapsed_ms: Date.now() - started,
  });
  if (!asin) return finish({ status: "error", exits: 0, error: `"${input}" is neither an ASIN (10 letters and digits, like B0D1XD1ZV3) nor an Amazon product link.` });
  if (isUrl && !fromUrl && !opts.country)
    return finish({ status: "error", exits: 0, error: `No known Amazon marketplace in "${input}". Pass the ASIN and a country instead.` });
  if (!market) return finish({ status: "error", exits: 0, error: unknownCountry(country) });

  const session = await start(opts, country, Number.isFinite(opts.timeoutMs) ? opts.timeoutMs! : 60_000);
  if (typeof session === "string") return finish({ status: "error", exits: 0, error: session });
  try {
    const page = await session.get(base.url, `product-${asin}`);
    if (!page) return finish({ ...session.failure(), exits: session.exits });
    if (page.kind === "not_found") return finish({ status: "not_found", exits: session.exits });
    const product = page.kind === "product" ? parseProduct(page.html, market, asin, page.d) : null;
    if (!product) return finish({ status: "error", exits: session.exits, error: `Amazon answered with another page (${page.url}).` });
    return finish({ status: "ok", exits: session.exits, product });
  } finally {
    await session.close();
  }
}
