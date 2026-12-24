<h1 align="center">amazon-scraper</h1>

<p align="center">
  <b>Scrape Amazon search results and product pages to JSON or CSV — from a real Chrome, on your machine, free.</b><br>
  Title, price, list price, rating, ratings count, badges and delivery for every product in the search;<br>for a product page also the seller, specs, images, variations, best sellers rank and the reviews Amazon prints on it. CLI and Node library.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/amazon-data-scraper"><img src="https://img.shields.io/npm/v/amazon-data-scraper?color=cb3837" alt="npm"></a>
  <a href="https://github.com/ProxyHatCom/amazon-scraper/actions/workflows/ci.yml"><img src="https://github.com/ProxyHatCom/amazon-scraper/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/npm/l/amazon-data-scraper" alt="MIT"></a>
</p>

Amazon's Product Advertising API is open only to affiliates with sales, and plain HTTP clients get a captcha or an error page. This tool opens Amazon in a real, headed Chrome ([Patchright](https://github.com/Kaliiiiiiiiii-Vinyzu/patchright)), loads only the HTML of each page (no images, scripts or styles), and gives you clean JSON. It runs on the same engine as [google-serp-api](https://github.com/ProxyHatCom/google-serp-api).

The npm package is called **`amazon-data-scraper`** (the name `amazon-scraper` was taken on npm).

## Quick start

You need Node 20+ and Google Chrome (or run `npx patchright install chrome`). On a server without a screen install Xvfb (`apt install xvfb`).

```bash
npx amazon-data-scraper "wireless earbuds" --limit 10          # search
npx amazon-data-scraper B0D1XD1ZV3 --country de --json         # one product, by ASIN or link
```

A search of one page takes 5–15 s: Chrome starts and Amazon answers (longer when Amazon refuses an IP or two first). Add `--details` to open every product's page as well (about 3 s more per product), and `--json` or `--csv products.csv` to keep the data:

```bash
npx amazon-data-scraper "mechanical keyboard" --country gb --limit 30 --details --json > keyboards.json
npx amazon-data-scraper "usb c cable" --limit 60 --no-sponsored --csv cables.csv
```

Amazon shows a captcha to most datacenter IPs, so from a VPS or cloud server you need residential IPs. Any HTTP proxy works (`PROXY_URL`); with [ProxyHat](https://proxyhat.com/?utm_source=github&utm_medium=referral&utm_campaign=amazon-scraper) you get residential IPs in 150+ countries, and the tool switches to a fresh IP when Amazon refuses one:

```bash
export PROXYHAT_API_KEY=...            # or PROXYHAT_USERNAME + PROXYHAT_PASSWORD
```

| Option | Meaning | Default |
|---|---|---|
| `--country` | marketplace and country of the exit IP: `us` → amazon.com, `gb` → amazon.co.uk, `de` → amazon.de … | `us` |
| `--limit` | search: most products to return, 1–200 | `20` |
| `--details` | search: also open each product's page (price box, seller, specs, images, variations, on-page reviews) | off |
| `--no-sponsored` | search: leave out ads | ads kept, marked `sponsored: true` |
| `--search` | treat the argument as a query even if it looks like an ASIN | off |
| `--json` | print JSON instead of a readable list | off |
| `--csv <file>` | search: also write the products to a CSV file (opens in Excel and Google Sheets) | — |

The exit code is `0` when Amazon answered (even with no products found), `2` when Amazon refused every IP, `3` when the product does not exist on that marketplace, and `1` on other errors.

## What you get

```jsonc
{
  "status": "ok",
  "query": "mechanical keyboard",
  "country": "gb",
  "marketplace": "amazon.co.uk",
  "total": "1-16 of over 50,000 results for",
  "products": [
    {
      "position": 2,
      "asin": "B0CS365B89",
      "title": "NEWMEN GM326 Mechanical Keyboard,Wired Gaming Keyboard,QWERTY,Black",
      "url": "https://www.amazon.co.uk/dp/B0CS365B89",
      "sponsored": false,
      "image": "https://m.media-amazon.com/images/I/71EQsPLVPbL._AC_UY218_.jpg",
      "price": { "text": "£23.99", "value": 23.99, "currency": "GBP" },
      "list_price": { "text": "£30.15", "value": 30.15, "currency": "GBP" },
      "rating": 4.3,
      "ratings_count": 1433,
      "bought": "1K+ bought in past month",
      "badge": "Amazon's Choice",
      "delivery": "FREE delivery Mon 28 Dec on your first eligible order to UK or Ireland …",
      "details": {                          // with --details; the same object a product lookup returns
        "asin": "B0CS365B89",
        "parent_asin": "B0CF8XQQVY",
        "brand": "NEWMEN",
        "price": { "text": "£23.99", "value": 23.99, "currency": "GBP" },
        "list_price": { "text": "£30.15", "value": 30.15, "currency": "GBP" },
        "discount": "-20%",
        "availability": "In stock",
        "in_stock": true,
        "rating": 4.3,
        "ratings_count": 1433,
        "rating_breakdown": { "1": 10, "2": 2, "3": 6, "4": 14, "5": 68 },   // percent
        "seller": "Newmen EU",
        "ships_from": "Amazon",
        "categories": ["PC & Video Games", "PC", "Accessories", "Gaming Keyboards"],
        "features": ["20 LED Backlit Effects Keyboard: The tkl mechanical keyboard offers …", …],
        "overview": { "Brand": "NEWMEN", "Compatible devices": "Laptop, PC, Tablet", … },
        "specs": { "Connectivity Technology": "USB-C", "Keyboard Backlighting Color Support": "RGB", … },
        "best_sellers_rank": [{ "rank": 198, "category": "PC & Video Games" }, { "rank": 11, "category": "PC Gaming Keyboards" }],
        "images": ["https://m.media-amazon.com/images/I/71EQsPLVPbL._AC_SL1500_.jpg", …],
        "variations": [{ "asin": "B0DH2CLZX2", "values": { "Colour Name": "Red Switch-Black/White Keycaps" }, "selected": false }, …],
        "reviews": [
          { "id": "R3B4SJRS3J38SG", "title": "Best budget keyboard", "rating": 5, "author": "…",
            "date": "Reviewed in the United Kingdom on 19 August 2026", "verified": true,
            "variant": "Colour Name: Red Switch", "helpful": "One person found this helpful",
            "text": "For my use its perfect! I use this for Minecraft, Roblox, gaming, and everyday use. …" },
          …
        ],
        "reviews_hidden": false
      }
    }
  ],
  "end_of_results": false,
  "exits": 2,
  "elapsed_ms": 108957
}
```

<sub>Real values from 22 Dec 2026 (30 products with details), trimmed with <code>…</code>.</sub>

Every field is described in [`src/types.ts`](src/types.ts). Fields Amazon does not show for a product are left out, not set to `null`. Texts (`delivery`, `bought`, `availability`, review dates) come in the marketplace's language, as printed.

## Node library

```bash
npm install amazon-data-scraper
```

```ts
import { searchProducts, getProduct, closeBrowsers } from "amazon-data-scraper";

const result = await searchProducts("wireless earbuds", { country: "us", limit: 10, details: 3 });
for (const p of result.products) console.log(p.asin, p.title, p.price?.value, p.details?.seller);

const one = await getProduct("B0D1XD1ZV3", { country: "de" }); // or a product link
console.log(one.status, one.product?.title, one.product?.reviews.length);

await closeBrowsers(); // the browser stays open between calls until you close it
```

Options: `country`, `limit`, `details` (`true` for every product, or a number for the first N), `sponsored` (`false` to leave out ads), `timeoutMs`, `maxExits` (how many IPs to try), `log` (progress messages). The parsers are exported too (`parseSearch`, `parseProduct`, `classifyPage`, `parsePrice`), if you fetch the HTML some other way.

## Known limitations

- **Review texts on amazon.com need a sign-in.** Amazon.com shows review texts only to signed-in visitors, and this tool does not sign in. For `us` you get the rating, the ratings count and the breakdown by stars, with `reviews: []` and `reviews_hidden: true`.
- **Only the reviews printed on the product page.** On amazon.co.uk and amazon.de that was 8–13 top reviews per product in December 2026. The full review list (`/product-reviews/`) is behind a sign-in on every marketplace, so there is no paging through all reviews.
- **Tested marketplaces: `us`, `gb`, `de`.** The other 19 (`fr`, `it`, `es`, `nl`, `be`, `ie`, `se`, `pl`, `tr`, `ca`, `mx`, `br`, `jp`, `in`, `au`, `sg`, `ae`, `sa`, `eg`) use the same page layout and are wired in, but have not been checked live; number formats or labels there may need a fix. Issues with a saved page are welcome.
- **Tested through residential proxies only.** We have not measured how long a home connection lasts without a proxy.
- **About one fresh IP in three gets a browser check** instead of the page. The tool does not solve it: it drops that IP and takes the next one (up to 8 per call with a proxy, 1 without). `exits` tells you how many it took; when all are refused the status is `blocked`.
- **No captcha solving,** no sign-in, no cart, no seller offer lists ("other sellers"), no Q&A.
- **About 22 products per search page** (16 organic plus ads, in Amazon's order). `--limit 60` opens three or four pages; `end_of_results: true` means Amazon offered no next page.
- **Prices depend on the exit IP.** Amazon shows price and delivery for the visitor's location; items that do not ship there may come without a price.
- **Amazon changes its markup** from time to time. Parsers are covered by tests on saved real pages; when a field goes missing, `AMAZON_SCRAPER_DEBUG=/some/dir` saves every page the tool reads.

## Good to know

- **Traffic.** Only the HTML document is loaded. Measured in December 2026: a search page is 0.35–0.55 MB, a product page 0.4–0.6 MB, a refused IP a few KB. 30 products with `--details` is about 14 MB.
- **Speed.** One Chrome, one page at a time: a search page in 5–15 s, then about 3 s per product page. 30 products with details took 109 s.
- **Sponsored products** are kept by default, with `sponsored: true`, because they take real positions on the page. `--no-sponsored` leaves them out and renumbers the rest.
- **Fair use.** You are responsible for how you use the data and for respecting Amazon's terms where they apply to you. Keep the rate modest.

## Running at scale

One IP is enough for a search or a few dozen product pages. Price monitoring across many ASINs, or the same products on several marketplaces every day, needs a pool of residential IPs that rotate and can be placed in the country whose prices you track. That is what [ProxyHat](https://proxyhat.com/?utm_source=github&utm_medium=referral&utm_campaign=amazon-scraper) sells: residential proxies in 150+ countries, paid per GB. Set `PROXYHAT_API_KEY` and the tool handles the exits and country targeting itself.

## License

MIT © [ProxyHat](https://proxyhat.com/?utm_source=github&utm_medium=referral&utm_campaign=amazon-scraper). Not affiliated with Amazon.
