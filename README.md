# SP Toolbox: free PDF and image tools for GitHub Pages

19 tools that run entirely in the visitor's browser. Files are never uploaded, so the site
needs no server and works on free GitHub Pages hosting.

| Group | Tools |
|---|---|
| Organize PDF | Merge, Split, Remove pages, Extract pages, Organize (reorder/rotate/delete), Rotate |
| Optimize | Compress PDF (re-saves photos, keeps text sharp) |
| Convert | JPG to PDF, PDF to JPG, PDF to Text |
| Edit and sign | Page numbers, Watermark, Sign PDF (draw or type), Edit properties |
| Security | Unlock PDF (removes restrictions, or the password if you know it), Protect PDF (AES-128) |
| Image tools | Compress image, Resize image, Convert image (JPG/PNG/WebP) |

Every tool also accepts locked PDFs: it asks for the password, then works normally.

## Folders

```
docs/     the finished website (GitHub Pages serves this)
site/     source: assets (CSS, JS, libraries) and the About/Privacy/Contact pages
build.py  settings + tool list; rebuilds docs/
```

## Publish

1. Create a new **public** GitHub repository named `pdf-tools`.
2. Copy everything from this folder into your local clone, then:
   ```
   git add -A
   git commit -m "First version of SP Toolbox"
   git push
   ```
3. Repository → Settings → Pages → Branch `main`, folder `/docs` → Save.
4. Because `spsolutions.tech` is already on your main site, this appears at
   `https://spsolutions.tech/pdf-tools/` automatically. Don't add a custom domain here.

If you name the repository something else, change `SITE_URL` in `build.py` to match and rebuild.

## Settings (top of build.py)

| Setting | What it does |
|---|---|
| `SITE_NAME`, `TAGLINE` | Site name and slogan |
| `SITE_URL` | Live address, used for Google and the sitemap |
| `CONTACT_EMAIL` | Shown on Contact and Privacy pages |
| `GOATCOUNTER_CODE` | Your GoatCounter site (counts visits and which tools are used) |
| `ADSENSE_CLIENT` | Your AdSense publisher ID (already filled in) |
| `ADSENSE_SLOTS` | Ad unit IDs per spot, after AdSense approval (numbers only) |
| `ADS_SPOTS_ON` | Turn each ad spot on/off: `tool_below`, `tool_bottom`, `home` |
| `ADS_ENABLED`, `ADS_PREVIEW` | Master switch, and preview boxes |

Build options: `python3 build.py --preview`, `--no-ads`, `--only tool_below`, `--disable home`.

After any change: `python3 build.py`, then commit and push.

## Analytics

Besides page views, GoatCounter records an event each time a tool finishes a job, shown as
paths like `tool-used/compress`. That tells you which tools people actually use.

## Libraries

pdf-lib (MIT), PDF.js (Apache 2.0), JSZip (MIT). Licenses are in `site/assets/vendor/licenses`.
