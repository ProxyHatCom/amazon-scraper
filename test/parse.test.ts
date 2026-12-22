import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { marketplaceOf, countryOfHost, normalizeCountry } from "../src/markets.js";
import {
  asinOf,
  classifyPage,
  nextPageHref,
  parseAmount,
  parseCount,
  parsePrice,
  parseProduct,
  parseRating,
  parseSearch,
  parseTotal,
} from "../src/parse.js";
import { productUrl, searchUrl } from "../src/scrape.js";
import { parseHTML } from "linkedom";

// Fixtures are real pages saved through a residential proxy in December 2026, with scripts, styles,
// tracking tokens, reviewer and creator names, review ids and the visitor's location removed.
const fx = (name: string) => readFileSync(new URL(`./fixtures/${name}.html`, import.meta.url), "utf8");
const doc = (html: string) => parseHTML(html).document as unknown as Document;
const US = marketplaceOf("us")!;
const DE = marketplaceOf("de")!;
const GB = marketplaceOf("gb")!;

describe("helpers", () => {
  it("reads amounts in both decimal conventions", () => {
    expect(parseAmount("1,299.00")).toBe(1299);
    expect(parseAmount("1.299,00")).toBe(1299);
    expect(parseAmount("36,93")).toBe(36.93);
    expect(parseAmount("19.97")).toBe(19.97);
    expect(parseAmount("1 299,00")).toBe(1299);
    expect(parseAmount("₹1,29,999")).toBe(129999);
    expect(parseAmount("1.299")).toBe(1299);
    expect(parseAmount("$.99")).toBe(0.99);
    expect(parseAmount("£3.99 4 Count")).toBe(3.99);
    expect(parseAmount("19.99 24.99")).toBe(19.99);
    expect(parseAmount("")).toBeUndefined();
  });
  it("reads prices with the marketplace currency", () => {
    expect(parsePrice("$19.97", "USD")).toEqual({ text: "$19.97", value: 19.97, currency: "USD" });
    expect(parsePrice("36,93 €", "EUR")).toEqual({ text: "36,93 €", value: 36.93, currency: "EUR" });
    expect(parsePrice("", "USD")).toBeUndefined();
  });
  it("reads ratings and counts", () => {
    expect(parseRating("4.6 out of 5 stars")).toBe(4.6);
    expect(parseRating("4,6 von 5 Sternen")).toBe(4.6);
    expect(parseRating("5つ星のうち4.6")).toBe(4.6);
    expect(parseRating("5つ星のうち4")).toBe(4);
    expect(parseRating("5 out of 5 stars")).toBe(5);
    expect(parseRating(undefined)).toBeUndefined();
    expect(parseCount("51.5K ratings")).toBe(51500);
    expect(parseCount("(1.4K)")).toBe(1400);
    expect(parseCount("85,465 ratings")).toBe(85465);
    expect(parseCount("(85.465)")).toBe(85465);
    expect(parseCount(undefined)).toBeUndefined();
  });
  it("finds an ASIN in ids and links", () => {
    expect(asinOf("B0HQ6189YS")).toBe("B0HQ6189YS");
    expect(asinOf("https://www.amazon.com/Some-Title/dp/B0HQ6189YS/ref=sr_1_3?th=1")).toBe("B0HQ6189YS");
    expect(asinOf("https://www.amazon.de/gp/product/B0C3HCD34R")).toBe("B0C3HCD34R");
    expect(asinOf("wireless earbuds")).toBeUndefined();
  });
  it("maps countries to marketplaces", () => {
    expect(normalizeCountry("UK")).toBe("gb");
    expect(marketplaceOf("gb")?.domain).toBe("amazon.co.uk");
    expect(marketplaceOf("zz")).toBeUndefined();
    expect(countryOfHost("www.amazon.de")).toBe("de");
    expect(countryOfHost("smile.amazon.co.uk")).toBe("gb");
    expect(countryOfHost("amazon.com.au")).toBe("au");
    expect(countryOfHost("notamazon.com")).toBeUndefined();
    expect(searchUrl("usb c cable", "de")).toBe("https://www.amazon.de/s?k=usb+c+cable");
    expect(productUrl("B0HQ6189YS", "uk")).toBe("https://www.amazon.co.uk/dp/B0HQ6189YS");
  });
});

describe("classifyPage", () => {
  it("recognises served pages", () => {
    expect(classifyPage("https://www.amazon.com/s?k=wireless+earbuds", fx("search-us"))).toBe("results");
    expect(classifyPage("https://www.amazon.co.uk/s?k=zzqqxx", fx("search-empty"))).toBe("empty");
    expect(classifyPage("https://www.amazon.com/dp/B0HQ6189YS", fx("product-us"))).toBe("product");
    expect(classifyPage("https://www.amazon.co.uk/dp/B000000000", fx("not-found"), undefined, 404)).toBe("not_found");
  });
  it("recognises refusals", () => {
    expect(classifyPage("https://www.amazon.com/s?k=x", fx("browser-check"))).toBe("captcha");
    expect(classifyPage("https://www.amazon.com/errors/validateCaptcha?x=1", "<html></html>")).toBe("captcha");
    expect(classifyPage("https://www.amazon.com/ap/signin?openid=1", "<html></html>")).toBe("signin");
    expect(classifyPage("https://www.amazon.com/s?k=x", "<html><body>hello</body></html>")).toBe("unknown");
    expect(classifyPage("https://www.amazon.com/s?k=x", "<html><body>busy</body></html>", undefined, 503)).toBe("captcha");
  });
});

describe("parseSearch", () => {
  it("reads a US results page", () => {
    const html = fx("search-us");
    const products = parseSearch(html, US);
    expect(products).toHaveLength(22);
    expect(products.filter((p) => p.sponsored)).toHaveLength(6);
    expect(products.map((p) => p.position)).toEqual(products.map((_, i) => i + 1));
    expect(new Set(products.map((p) => p.asin)).size).toBe(22);
    const first = products.find((p) => !p.sponsored)!;
    expect(first).toMatchObject({
      asin: "B0HQ6189YS",
      url: "https://www.amazon.com/dp/B0HQ6189YS",
      price: { text: "$19.97", value: 19.97, currency: "USD" },
      list_price: { value: 199.99 },
      rating: 4.6,
      ratings_count: 129,
      badge: "Overall Pick",
    });
    expect(first.title).toMatch(/^Wireless Earbuds/);
    expect(first.image).toMatch(/^https:\/\/m\.media-amazon\.com\//);
    expect(first.delivery).toMatch(/FREE delivery/);
    for (const p of products) {
      expect(p.asin).toMatch(/^[A-Z0-9]{10}$/);
      expect(p.title.length).toBeGreaterThan(5);
    }
    const d = doc(html);
    expect(parseTotal(d)).toMatch(/of over 30,000 results/);
    expect(nextPageHref(d)).toMatch(/^\/s\?k=wireless\+earbuds&page=2/);
  });
  it("reads a German results page", () => {
    const products = parseSearch(fx("search-de"), DE);
    expect(products).toHaveLength(22);
    const anker = products.find((p) => p.asin === "B0C3HCD34R")!;
    expect(anker).toMatchObject({
      url: "https://www.amazon.de/dp/B0C3HCD34R",
      price: { text: "36,93 €", value: 36.93, currency: "EUR" },
      list_price: { value: 42.99 },
      rating: 4.6,
      ratings_count: 85465,
      sponsored: false,
    });
    expect(anker.bought).toMatch(/5000\+/);
  });
  it("reads a UK results page", () => {
    const products = parseSearch(fx("search-gb"), GB);
    expect(products).toHaveLength(22);
    const first = products.find((p) => !p.sponsored)!;
    expect(first).toMatchObject({
      asin: "B0CS365B89",
      price: { text: "£23.99", value: 23.99, currency: "GBP" },
      list_price: { value: 30.15 },
      rating: 4.3,
      ratings_count: 1433,
      badge: "Amazon's Choice",
      bought: "1K+ bought in past month",
    });
  });
  it("does not take a ranking label for a purchase count", () => {
    const products = parseSearch(fx("search-us"), US);
    expect(products.find((p) => p.asin === "B0HV1YGZQ6")!.bought).toBeUndefined();
    for (const p of products) if (p.bought) expect(p.bought).toMatch(/\d\s?K?\+ bought/);
    expect(products.filter((p) => p.bought).length).toBeGreaterThan(5);
  });
  it("drops ads before removing repeats", () => {
    const card = (asin: string, ad: boolean) =>
      `<div data-component-type="s-search-result" data-asin="${asin}"><h2><span>Product ${asin}</span></h2>` +
      `<a class="a-link-normal s-no-outline" href="/dp/${asin}">x</a>${ad ? '<span class="puis-sponsored-label-text">Sponsored</span>' : ""}</div>`;
    const html = `<html><body><div class="s-main-slot">${card("B000000001", true)}${card("B000000002", false)}${card("B000000001", false)}</div></body></html>`;
    expect(parseSearch(html, US).map((p) => [p.asin, p.sponsored])).toEqual([["B000000001", true], ["B000000002", false]]);
    expect(parseSearch(html, US, undefined, false).map((p) => p.asin)).toEqual(["B000000002", "B000000001"]);
  });
  it("returns nothing for an empty or foreign page", () => {
    expect(parseSearch(fx("search-empty"), GB)).toEqual([]);
    expect(parseSearch(fx("browser-check"), US)).toEqual([]);
    expect(nextPageHref(doc(fx("search-empty")))).toBeUndefined();
  });
});

describe("parseProduct", () => {
  it("reads a US product page, where review texts are hidden from signed-out visitors", () => {
    const p = parseProduct(fx("product-us"), US)!;
    expect(p).toMatchObject({
      asin: "B0HQ6189YS",
      parent_asin: "B0HS84FTTW",
      url: "https://www.amazon.com/dp/B0HQ6189YS",
      brand: "WHYKJTEK",
      price: { text: "$19.97", value: 19.97, currency: "USD" },
      list_price: { value: 199.99 },
      discount: "-90%",
      availability: "In Stock",
      in_stock: true,
      rating: 4.6,
      ratings_count: 129,
      rating_breakdown: { 5: 82, 4: 10, 3: 3, 2: 0, 1: 5 },
      seller: "rongshangchengkeji",
      ships_from: "Amazon",
      reviews: [],
      reviews_hidden: true,
    });
    expect(p.categories).toEqual(["Electronics", "Headphones, Earbuds & Accessories", "Headphones & Earbuds", "Earbud Headphones"]);
    expect(p.features).toHaveLength(5);
    expect(p.overview).toMatchObject({ Brand: "WHYKJTEK", "Model Name": "A60", Color: "Jet Black" });
    expect(Object.keys(p.specs).length).toBeGreaterThan(10);
    expect(p.best_sellers_rank).toEqual([
      { rank: 137, category: "Electronics" },
      { rank: 19, category: "Earbud & In-Ear Headphones" },
    ]);
    expect(p.images).toHaveLength(9);
    expect(p.variations).toHaveLength(3);
    expect(p.variations).toContainEqual({ asin: "B0HRJD9D9H", values: { Color: "Rose Gold" }, selected: false });
    expect(p.variations.filter((v) => v.selected).map((v) => v.asin)).toEqual(["B0HQ6189YS"]);
  });
  it("reads a UK product page with the reviews printed on it", () => {
    const p = parseProduct(fx("product-gb"), GB)!;
    expect(p).toMatchObject({
      asin: "B0HC6G9GYQ",
      parent_asin: "B0HHHQJTCV",
      brand: "KEMOVE",
      price: { text: "£79.99", value: 79.99, currency: "GBP" },
      availability: "In stock",
      in_stock: true,
      rating: 4.6,
      ratings_count: 15,
      rating_breakdown: { 5: 58, 4: 42, 3: 0, 2: 0, 1: 0 },
      seller: "TMKB Tech",
      reviews_hidden: false,
    });
    expect(p.list_price).toBeUndefined();
    expect(p.categories.at(-1)).toBe("Keyboard");
    expect(p.overview["Connectivity technology"]).toBe("2.4G, Bluetooth, USB-C");
    expect(p.variations).toContainEqual({ asin: "B0HC6G9GYQ", values: { "Colour Name": "White" }, selected: true });
    expect(p.reviews).toHaveLength(8);
    expect(p.reviews[0]).toMatchObject({
      id: "R0000000000001",
      title: "Love this keyboard",
      rating: 5,
      author: "Reviewer 1",
      date: "Reviewed in the United Kingdom on 26 October 2026",
      variant: "Colour Name: Grey",
    });
    expect(p.reviews[0]!.text).toMatch(/^First off, let me just say/);
    for (const r of p.reviews) expect(r.rating).toBeGreaterThanOrEqual(1);
  });
  it("reads a German product page that is out of stock", () => {
    const p = parseProduct(fx("product-de"), DE)!;
    expect(p).toMatchObject({
      asin: "B0D1XD1ZV3",
      brand: "Apple",
      in_stock: false,
      rating: 4.6,
      ratings_count: 46869,
      rating_breakdown: { 5: 84, 4: 8, 3: 3, 2: 1, 1: 4 },
    });
    expect(p.price).toBeUndefined();
    expect(p.availability).toMatch(/^Derzeit nicht verfügbar/);
    expect(p.categories[0]).toBe("Elektronik & Foto");
    expect(p.best_sellers_rank).toEqual([
      { rank: 195926, category: "Elektronik & Foto" },
      { rank: 2223, category: "In-Ear-Ohrhörer" },
    ]);
    expect(p.reviews).toHaveLength(9);
    expect(p.reviews[0]).toMatchObject({ id: "R0000000000001", verified: true, rating: 5, title: "Sehr gut 👍" });
  });
  it("returns null for a page that is not a product", () => {
    expect(parseProduct(fx("not-found"), GB)).toBeNull();
    expect(parseProduct(fx("search-us"), US)).toBeNull();
  });
});
