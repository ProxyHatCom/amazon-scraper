export {
  searchProducts,
  getProduct,
  closeBrowsers,
  defaultPool,
  searchUrl,
  productUrl,
  type CommonOptions,
  type SearchOptions,
  type ProductOptions,
} from "./scrape.js";
export {
  parseSearch,
  parseCard,
  parseProduct,
  parseReview,
  parsePrice,
  parseAmount,
  parseRating,
  parseCount,
  parseTotal,
  nextPageHref,
  classifyPage,
  asinOf,
  type Market,
  type PageKind,
} from "./parse.js";
export { MARKETPLACES, marketplaceOf, countryOfHost, normalizeCountry, type Marketplace } from "./markets.js";
export type * from "./types.js";
export { ExitPool, type PoolOptions } from "google-serp-api";
