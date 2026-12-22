export interface Price {
  /** As Amazon prints it: "$19.97", "36,93 €". */
  text: string;
  /** The amount as a number, when the text is one: 19.97, 36.93. */
  value?: number;
  /** Currency of the marketplace: "USD", "EUR". */
  currency?: string;
}

/** A product as a search results card shows it. */
export interface Product {
  /** Place among the returned products, from 1. */
  position: number;
  asin: string;
  title: string;
  /** Clean product page link: https://www.amazon.com/dp/<asin>. */
  url: string;
  image?: string;
  price?: Price;
  /** The crossed-out price next to it. */
  list_price?: Price;
  /** Average rating, 1–5. */
  rating?: number;
  /** Number of ratings (the exact number, not the rounded "51.5K" printed on the card). */
  ratings_count?: number;
  /** "10K+ bought in past month", in the marketplace's language. */
  bought?: string;
  /** "Overall Pick", "Amazon's Choice", "Limited time deal", "Best Seller". */
  badge?: string;
  /** An ad placed among the results. */
  sponsored: boolean;
  prime?: boolean;
  /** Delivery text as printed: "FREE delivery Sat, Dec 26". */
  delivery?: string;
  coupon?: string;
  /** "More Buying Choices $15.99 (7 used & new offers)". */
  more_offers?: string;
  /** With `details`: the product page. */
  details?: ProductPage;
}

export interface Review {
  id: string;
  title?: string;
  /** Stars, 1–5. */
  rating?: number;
  author?: string;
  /** As printed, in the marketplace's language: "Reviewed in the United Kingdom on 26 October 2026". */
  date?: string;
  /** Marked "Verified Purchase". */
  verified: boolean;
  /** The variant reviewed: "Colour: Black". */
  variant?: string;
  text: string;
  /** "12 people found this helpful", as printed. */
  helpful?: string;
}

export interface Variation {
  asin: string;
  /** { "Color": "Jet Black" } */
  values: Record<string, string>;
  /** The variation this page is about. */
  selected: boolean;
}

/** What a product page shows. */
export interface ProductPage {
  asin: string;
  /** ASIN of the family of variations (colours, sizes) this product belongs to. */
  parent_asin?: string;
  url: string;
  title: string;
  brand?: string;
  price?: Price;
  list_price?: Price;
  /** "-90%" */
  discount?: string;
  /** "In Stock", "Currently unavailable.", as printed. */
  availability?: string;
  /** The page has an Add to Cart button. */
  in_stock: boolean;
  rating?: number;
  ratings_count?: number;
  /** Share of ratings by stars, in percent: { "5": 84, "4": 9, "3": 3, "2": 1, "1": 3 }. */
  rating_breakdown?: Record<string, number>;
  bought?: string;
  /** Sold by. */
  seller?: string;
  /** Ships from. */
  ships_from?: string;
  delivery?: string;
  /** Category path, from the top. */
  categories: string[];
  /** "About this item" bullets. */
  features: string[];
  /** The short table next to the price: Brand, Colour, Form factor … */
  overview: Record<string, string>;
  /** "Product information" / "Technical details" tables. */
  specs: Record<string, string>;
  best_sellers_rank: { rank: number; category: string }[];
  /** Full-size images. */
  images: string[];
  variations: Variation[];
  /** Reviews printed on the product page (Amazon picks up to about ten "top reviews"). */
  reviews: Review[];
  /**
   * True when Amazon asked to sign in instead of printing reviews (amazon.com does this to
   * visitors without an account). The rating, count and breakdown are still there.
   */
  reviews_hidden: boolean;
}

export type Status = "ok" | "empty" | "blocked" | "error";

export interface SearchResult {
  query: string;
  /** Two-letter country of the marketplace and of the exit IP. */
  country: string;
  /** "amazon.com", "amazon.de". */
  marketplace: string;
  search_url: string;
  /**
   * ok — products found; empty — Amazon found nothing; blocked — every IP tried got Amazon's
   * captcha or error page; error — anything else (see `error`).
   */
  status: Status;
  products: Product[];
  /** "over 30,000": what Amazon says about the number of results, as printed. */
  total?: string;
  /** No further pages: asking for a higher limit would not return more. */
  end_of_results: boolean;
  /** Browsers (exit IPs) used. */
  exits: number;
  elapsed_ms: number;
  error?: string;
}

export interface ProductResult {
  asin: string;
  country: string;
  marketplace: string;
  url: string;
  /** ok; not_found — Amazon has no such product in this marketplace; blocked; error. */
  status: "ok" | "not_found" | "blocked" | "error";
  product?: ProductPage;
  exits: number;
  elapsed_ms: number;
  error?: string;
}
