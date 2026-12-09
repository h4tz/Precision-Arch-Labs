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

## Not yet connected

- Checkout / order submission and file upload sending (the form validates but does not send anything yet)
- Newsletter sign-up
- "Log in" / "Create account" links
- Warranty terms link
