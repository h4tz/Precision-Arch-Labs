# Precision Arches Lab — website

Static website for PAL (Precision Arches Lab), a lab-to-lab full-arch zirconia lab. No build step and no dependencies: plain HTML, CSS and JavaScript.

## Pages

| File | What it is |
|---|---|
| `index.html` | Landing page: hero (Ti-bar / Ti-base video), 10-year warranty, turnaround calendar, how it works, sign-up |
| `arches.html` | The four products with prices, product videos and the comparison table |
| `build.html` | Arch builder / order form (product, service, arch, implants, screw type, return date, shades, file upload) |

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

## Deploy

Any static host works (Netlify, Vercel, Cloudflare Pages, GitHub Pages). Point it at this folder; there is nothing to build.

## Checkout (mock Stripe)

In `build.html`, **Add to order** puts the arch in the order drawer with its price (per arch, from `PRICE`: Zirconia arch $999, On Ti-base $999, On Ti-bar $1,499, Unfinished $599; "Upper and lower" counts as two arches). **Checkout** opens a Stripe-style payment step in the drawer, and paying shows an order confirmation and clears the cart.

The payment is simulated by `MockStripe` in the page: no network calls, nothing is charged and no card data is kept. Test cards:

| Card | Result |
|---|---|
| `4242 4242 4242 4242` | Succeeds |
| `4000 0000 0000 0002` | Declined |
| `4000 0000 0000 9995` | Insufficient funds |
| `4000 0000 0000 0069` | Expired card |
| `4000 0000 0000 0127` | Incorrect CVC |

Any future expiry date and any CVC work. `MockStripe.createPaymentIntent()` and `MockStripe.confirmCardPayment()` match the shape of the real flow (server creates a PaymentIntent, Stripe.js confirms it), so they can be swapped for real Stripe later.

## Not yet connected

- Real payments (see above) and sending the uploaded files with the order
- Newsletter sign-up
- Warranty terms link
