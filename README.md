# Precision Arches Lab — website

Static website for PAL (Precision Arches Lab), a lab-to-lab full-arch zirconia lab. No build step and no dependencies: plain HTML, CSS and JavaScript.

## Pages

| File | What it is |
|---|---|
| `index.html` | Landing page: hero (Ti-bar / Ti-base video), 10-year warranty, turnaround calendar, how it works, sign-up |
| `arches.html` | The four products with prices, product videos and the comparison table |
| `build.html` | Arch builder / order form (product, service, arch, implants, implant system, abutment platform, screw type, return date, shades, file upload, live price) |
| `about.html`, `support.html`, `shipping.html`, `warranty.html`, `terms.html` | Company and policy pages. The FAQ is on the Support page. |
| `privacy.html` | Privacy Policy |

Details still missing from a page are marked `<mark>[like this]</mark>`. Pages with missing details are listed as `DRAFTS` in `middleware.js`, so the public can't open them, even after launch.

Each page is self-contained (styles and scripts are inside the HTML file).

## Assets

- `img/logo-light.webp`, `img/logo-dark.webp`: logo for light and dark mode (switches automatically with the visitor's system theme)
- `img/hero-tibar.webp`, `img/card-*.webp`, `img/bv-*.webp`: still pictures shown instantly while a video loads
- `img/warranty-arch.webp`: warranty section image
- `media/hero*.{webm,mp4}`: landing-page hero video
- `media/card-{z,b,t,u}*.{webm,mp4}`: product videos (Arches page; also the "Upper" view in the builder)
- `media/bv-{z,b,t,u}-{l,b}*.{webm,mp4}`: builder videos for "Lower" (`-l`) and "Both" (`-b`)

Product codes: `z` Zirconia arch, `b` On Ti-base, `t` On Ti-bar, `u` Unfinished zirconia.
Files ending in `-dark` are the dark-mode versions. Each video has an AV1 `.webm` (smaller, used by modern browsers) and an H.264 `.mp4` fallback.

## Run locally

Open `index.html` in a browser, or serve the folder:

```
python3 -m http.server 8000
```

then visit http://localhost:8000

## Deploy (Vercel)

The site is static, plus three Vercel serverless functions in `api/`:

| File | What it does |
|---|---|
| `api/order.js` | Receives the order after checkout, re-checks every field, works out the price on the server and emails milling (Rx and files), billing (invoice details) and the customer through Gmail (Nodemailer). |
| `api/lead.js` | Emails the team when someone leaves their address in the homepage "Get started" form. |
| `api/upload.js` | Lets the browser upload scan files straight to Vercel Blob storage (up to 250 MB each). The order email links to the files. |

Import the GitHub repo into Vercel (no build settings needed), then set these environment variables in **Vercel → Project → Settings → Environment Variables**:

| Variable | Value |
|---|---|
| `GMAIL_USER` | Address the emails are sent from: `info@precisionarcheslab.com` |
| `GMAIL_APP_PASSWORD` | A Gmail App Password for that account (Google Account → Security → 2-Step Verification → App passwords) |
| `MAIL_TO_MILLING` | Optional. Who gets the Rx and scan files (no prices). Default `milling@precisionarcheslab.com`. Several addresses: comma-separated. |
| `MAIL_TO_BILLING` | Optional. Who gets the invoice details (line items, total, payment; no files). Default `billing@precisionarcheslab.com`. |
| `MAIL_TO_LEADS` | Optional. Who gets "Get started" requests. Default `info@precisionarcheslab.com`. |
| `BLOB_READ_WRITE_TOKEN` | Added automatically when you create a Blob store (Storage → Create → Blob) and connect it to the project |

Redeploy after changing a variable. Every branch gets its own preview link, so `dev` can be tested end to end without touching `main`.

Locally (`python3 -m http.server`) the pages work, but uploads and order emails need the Vercel functions.

## Pre-launch lock

`middleware.js` runs before every request on Vercel. Until launch:

- The public sees `soon.html`. Other pages redirect to it, and `/api/*` refuses orders and uploads. `privacy.html` stays public.
- The team signs in at `/team` and then sees the whole site at its normal addresses for 30 days. `/team?out` signs out.

| Variable | Value |
|---|---|
| `TEAM_PASSWORD` | Password for `/team`, at least 12 characters. Changing it signs everyone out. Never commit it: this repo is public. |
| `SITE_LIVE` | Set to `true` on launch day to open the site to everyone. Leave unset until then. |

Set them for both Production and Preview, and redeploy after a change. With neither set, the site stays locked and nobody can sign in.

The lock only works on Vercel, not when the files are served locally.

## Order flow

1. **Add to order** (`build.html`) uploads the case files to Blob storage, then adds the case with its full Rx and an optional case reference to the order drawer, priced per arch (`PRICE`: Zirconia arch $999, On Ti-base $999, On Ti-bar $1,499, Unfinished $599; "Upper and lower" counts as two arches).
2. **Checkout** asks for lab and shipping details (remembered on that device for next time) and card details.
3. **Pay** takes a mock payment, then sends the order to `api/order.js`. Milling gets "New Rx PAL-…" with every case, the lab details and file links; billing gets "Invoice PAL-…" with the line items, total and payment. **Reply** on either goes to the customer. The customer gets a confirmation with the order number. If sending fails, **Send order** retries without paying again.

### Dates and details still to confirm

Business days leave out weekends and US federal holidays. Add the facility's own holidays to `CLOSED` in `index.html`, `arches.html` and `build.html`.

In `build.html`, `SHIP_DAYS` is the transit time in business days (0 until confirmed). The shipping amount and the "Only Milling" price are shown as `<mark>[…]</mark>` until confirmed; "Only Milling" is charged at the normal price for now.

### Mock payments

The payment is simulated by `MockStripe` in the page: nothing is charged and no card data is kept or sent. Test cards:

| Card | Result |
|---|---|
| `4242 4242 4242 4242` | Succeeds |
| `4000 0000 0000 0002` | Declined |
| `4000 0000 0000 9995` | Insufficient funds |
| `4000 0000 0000 0069` | Expired card |
| `4000 0000 0000 0127` | Incorrect CVC |

Any future expiry date and any CVC work. `MockStripe.createPaymentIntent()` and `MockStripe.confirmCardPayment()` match the shape of the real flow, so they can be swapped for real Stripe later (then the order email should be sent from a Stripe webhook).

## Not yet connected

- Real payments (Stripe)
