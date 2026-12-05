#!/usr/bin/env python3
"""
SP Toolbox site builder: writes the whole website into ./docs for GitHub Pages.

Usage:  python3 build.py            normal build
        python3 build.py --preview  show dashed "Ad space" boxes
        python3 build.py --no-ads   build without any ads
        python3 build.py --help     all options
"""
import argparse, html, json, shutil
from pathlib import Path

# ======================= SETTINGS =======================
SITE_NAME = "SP Toolbox"
TAGLINE = "Free PDF and image tools that work right in your browser"
# Live address of this site, no trailing slash. Used for Google (canonical links, sitemap).
SITE_URL = "https://spsolutions.tech/pdf-tools"
CONTACT_EMAIL = "hello@spsolutions.tech"

# GoatCounter: the "xxx" in https://xxx.goatcounter.com ("" turns analytics off)
GOATCOUNTER_CODE = "spsolutions"
# Google Search Console HTML-tag code (leave "" if you verified with DNS, as you did)
GOOGLE_SITE_VERIFICATION = ""

# ---- Google AdSense ----
ADSENSE_CLIENT = "ca-pub-3904923338830593"
# Ad unit IDs from AdSense > Ads > By ad unit. Numbers only, e.g. "1234567890".
ADSENSE_SLOTS = {
    "tool_below": "",   # tool pages: under the tool, above "How to"
    "tool_bottom": "",  # tool pages: between FAQ and "More tools"
    "home": "",         # home page: between tool groups
}
# Switch each spot on (True) or off (False).
ADS_SPOTS_ON = {"tool_below": True, "tool_bottom": True, "home": True}
ADS_ENABLED = True       # False = no ads at all
ADS_PREVIEW = False      # True = dashed boxes where ads go (don't publish with True)
# This site is for a general audience, so normal ads are allowed. Set True only if
# you aim the site at children.
ADS_CHILD_DIRECTED = False
# =========================================================

ROOT = Path(__file__).parent
SRC = ROOT / "site"
OUT = ROOT / "docs"
e = lambda s: html.escape(str(s), quote=True)

CATS = [
    ("organize", "Organize PDF", "#2F6FED"),
    ("optimize", "Optimize", "#159A63"),
    ("convert", "Convert", "#E67A12"),
    ("edit", "Edit and sign", "#7C4DE8"),
    ("security", "Security", "#D93B48"),
    ("image", "Image tools", "#0B97A8"),
]
CAT = {c[0]: {"name": c[1], "color": c[2]} for c in CATS}

# Small symbols drawn inside the document icon (24x24 viewBox).
SYM = {
 "merge": '<path d="M5 6h5l3 6-3 6H5M19 12h-6"/>',
 "split": '<path d="M12 4v16M8 8l-4 4 4 4M16 8l4 4-4 4"/>',
 "remove": '<path d="M7 7l10 10M17 7 7 17"/>',
 "extract": '<path d="M12 18V6M7 11l5-5 5 5M6 20h12"/>',
 "organize": '<rect x="5" y="5" width="6" height="6" rx="1"/><rect x="13" y="5" width="6" height="6" rx="1"/><rect x="5" y="13" width="6" height="6" rx="1"/><rect x="13" y="13" width="6" height="6" rx="1"/>',
 "rotate": '<path d="M19 12a7 7 0 1 1-2.1-5M19 4v4h-4"/>',
 "compress": '<path d="M12 3v6M9 6l3 3 3-3M12 21v-6M9 18l3-3 3 3M5 12h14"/>',
 "image": '<rect x="4" y="5" width="16" height="14" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="m5 18 5-5 3 3 2-2 4 4"/>',
 "text": '<path d="M5 6h14M5 10h14M5 14h10M5 18h7"/>',
 "number": '<path d="M9 4 7 20M17 4l-2 16M4 9h16M3 15h16"/>',
 "drop": '<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/>',
 "pen": '<path d="M4 20l4-1 11-11-3-3L5 16zM14 6l3 3M4 20h16"/>',
 "info": '<circle cx="12" cy="12" r="8"/><path d="M12 11v5M12 8h.01"/>',
 "unlock": '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.5-2"/>',
 "lock": '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
 "shrink": '<path d="M4 9V4h5M20 15v5h-5M4 4l6 6M20 20l-6-6"/>',
 "resize": '<path d="M4 15v5h5M20 9V4h-5M4 20l7-7M20 4l-7 7"/>',
 "swap": '<path d="M5 8h13l-3-3M19 16H6l3 3"/>',
}

# id, category, name, symbol, short description, button label, accept, multiple,
# page title (for Google), steps, FAQ
TOOLS = [
 dict(id="merge", cat="organize", name="Merge PDF", sym="merge", desc="Combine several PDFs into one file, in the order you want.",
      button="Merge PDF", accept="pdf", multiple=True, minFiles=2, title="Merge PDF files online, free and private",
      steps=["Select two or more PDF files, or drop them on the page.", "Drag the files into the order you want.", "Press “Merge PDF” and download your combined file."],
      faq=[("Is there a limit on how many files I can merge?", "There's no fixed limit. Because everything runs on your device, very large batches depend on your computer's memory."),
           ("Will the quality change?", "No. Pages are copied exactly as they are, so text, images and links stay the same.")]),
 dict(id="split", cat="organize", name="Split PDF", sym="split", desc="Break a PDF into single pages, page ranges or equal parts.",
      button="Split PDF", accept="pdf", title="Split PDF into pages or ranges, free",
      steps=["Select the PDF you want to split.", "Choose every page, your own ranges (like 1-3, 4-8) or a fixed number of pages per file.", "Press “Split PDF” and download the files as a ZIP."],
      faq=[("How do I get just a few pages?", "Use Custom ranges, or the Extract pages tool to pull chosen pages into one new PDF."),
           ("Can I split a password-protected PDF?", "Yes. You'll be asked for the password, and the split files are saved without it.")]),
 dict(id="remove-pages", cat="organize", name="Remove pages", sym="remove", desc="Delete pages you don't need from a PDF.",
      button="Remove pages", accept="pdf", title="Delete pages from a PDF online",
      steps=["Select your PDF.", "Click the pages you want to delete, or type them in (like 2, 5-7).", "Press “Remove pages” and download the new PDF."],
      faq=[("Is the original file changed?", "No. Your original stays as it is. You download a new copy without the removed pages.")]),
 dict(id="extract-pages", cat="organize", name="Extract pages", sym="extract", desc="Pull out the pages you choose into a new PDF.",
      button="Extract pages", accept="pdf", title="Extract pages from a PDF, free",
      steps=["Select your PDF.", "Click the pages you want to keep.", "Choose one PDF or a separate file per page, then download."],
      faq=[("What's the difference from Split PDF?", "Extract lets you pick exact pages by clicking them. Split cuts the whole document into parts.")]),
 dict(id="organize", cat="organize", name="Organize PDF", sym="organize", desc="Reorder, rotate and delete pages with a visual page view.",
      button="Save PDF", accept="pdf", title="Reorder, rotate and delete PDF pages",
      steps=["Select your PDF to see every page.", "Drag pages into a new order, rotate them or delete the ones you don't need.", "Press “Save PDF” to download the organized file."],
      faq=[("Can I undo a deleted page?", "Yes. Deleted pages are greyed out until you save. Press the restore button under the page, or Reset to start again.")]),
 dict(id="rotate", cat="organize", name="Rotate PDF", sym="rotate", desc="Turn sideways or upside-down pages the right way up.",
      button="Rotate PDF", accept="pdf", title="Rotate PDF pages online, free",
      steps=["Select your PDF.", "Click any page to turn it 90°, or rotate every page at once.", "Press “Rotate PDF” and download."],
      faq=[("Is the rotation permanent?", "Yes. The new rotation is saved in the file, so it shows correctly in every PDF reader.")]),
 dict(id="compress", cat="optimize", name="Compress PDF", sym="compress", desc="Make PDFs smaller for email and uploads, keeping text sharp.",
      button="Compress PDF", accept="pdf", multiple=True, title="Compress PDF: reduce file size online, free",
      steps=["Select one or more PDF files.", "Pick a compression level. Recommended suits most files.", "Press “Compress PDF” and see how much smaller it got."],
      faq=[("How much smaller will my PDF get?", "PDFs with photos or scanned pages usually shrink a lot. Text-only PDFs are already small, so they may barely change."),
           ("Does compression make text blurry?", "No. Only pictures are re-saved. Text stays sharp and you can still select and search it.")]),
 dict(id="jpg-to-pdf", cat="convert", name="JPG to PDF", sym="image", desc="Turn photos and images into a single PDF.",
      button="Convert to PDF", accept="image", multiple=True, title="JPG to PDF: convert images to PDF, free",
      steps=["Select your images (JPG, PNG, WebP and more).", "Put them in order and choose page size, orientation and margins.", "Press “Convert to PDF” and download."],
      faq=[("Will my phone photos be the right way up?", "Yes. The tool reads each photo's orientation, so portrait photos stay upright."),
           ("Can I convert PNG to PDF?", "Yes. PNG, WebP, GIF and BMP images work as well as JPG.")]),
 dict(id="pdf-to-jpg", cat="convert", name="PDF to JPG", sym="image", desc="Save each PDF page as a JPG or PNG image.",
      button="Convert to images", accept="pdf", zipName=None, title="PDF to JPG: convert PDF pages to images",
      steps=["Select your PDF.", "Choose JPG or PNG and the quality you need.", "Press “Convert to images” and download them as a ZIP."],
      faq=[("Which quality should I pick?", "Standard (150 DPI) suits screens and sharing. Print (300 DPI) gives sharper images for printing but bigger files.")]),
 dict(id="pdf-to-text", cat="convert", name="PDF to Text", sym="text", desc="Copy all the text out of a PDF into a plain text file.",
      button="Extract text", accept="pdf", title="PDF to Text: extract text from a PDF",
      steps=["Select your PDF.", "Press “Extract text”.", "Copy the text or download it as a .txt file."],
      faq=[("Why is no text found?", "Scanned PDFs are pictures of pages, so they contain no text to copy. You'd need OCR software for those.")]),
 dict(id="page-numbers", cat="edit", name="Add page numbers", sym="number", desc="Number your pages, with the position and style you choose.",
      button="Add page numbers", accept="pdf", title="Add page numbers to a PDF online",
      steps=["Select your PDF.", "Choose the position, format (like “Page 1 of 10”) and size.", "Press “Add page numbers” and download."],
      faq=[("Can I skip the cover page?", "Yes. Tick “Don't number the first page” and choose the number the next page should start at.")]),
 dict(id="watermark", cat="edit", name="Add watermark", sym="drop", desc="Stamp text like CONFIDENTIAL or DRAFT across every page.",
      button="Add watermark", accept="pdf", title="Add a watermark to a PDF, free",
      steps=["Select your PDF.", "Type your text and choose size, color, opacity and angle.", "Press “Add watermark” and download."],
      faq=[("Can I write a watermark in my language?", "Yes. Any language works. Text that isn't in the Latin alphabet is added as a high-quality image.")]),
 dict(id="sign", cat="edit", name="Sign PDF", sym="pen", desc="Draw or type your signature and place it on the page.",
      button="Sign PDF", accept="pdf", title="Sign a PDF online: draw or type your signature",
      steps=["Select the PDF you need to sign.", "Draw your signature, or type your name and pick a style.", "Drag the signature into place, then press “Sign PDF” and download."],
      faq=[("Is this a legally binding signature?", "It adds a picture of your signature, like signing on paper. Many everyday forms accept this, but some contracts need a certified digital signature. Check with whoever asked for it."),
           ("Is my signature stored?", "No. It exists only in your browser while you work and is never uploaded.")]),
 dict(id="edit-metadata", cat="edit", name="Edit PDF properties", sym="info", desc="Change the title, author, subject and keywords of a PDF.",
      button="Save properties", accept="pdf", title="Edit PDF metadata: title, author, keywords",
      steps=["Select your PDF. Its current properties appear.", "Edit the title, author, subject or keywords.", "Press “Save properties” and download."],
      faq=[("Why change PDF properties?", "The title shows in browser tabs and search results, and the author and keywords help people find and sort your documents.")]),
 dict(id="unlock", cat="security", name="Unlock PDF", sym="unlock", desc="Remove a PDF password or printing and copying restrictions.",
      button="Unlock PDF", accept="pdf", title="Unlock PDF: remove password and restrictions",
      steps=["Select the locked PDF.", "If it asks for a password when opening, type it in.", "Press “Unlock PDF” and download a copy with no password or restrictions."],
      faq=[("Can it unlock a PDF if I forgot the password?", "If the PDF only blocks printing, copying or editing, yes, no password is needed. If it needs a password to open, you must know it. We don't guess or crack passwords."),
           ("Is it safe?", "Yes. Your file and password never leave your device.")]),
 dict(id="protect", cat="security", name="Protect PDF", sym="lock", desc="Add a password so only the right people can open your PDF.",
      button="Protect PDF", accept="pdf", title="Password protect a PDF, free and private",
      steps=["Select your PDF.", "Type a password twice and choose whether printing, copying and editing are allowed.", "Press “Protect PDF” and download the locked file."],
      faq=[("How strong is the protection?", "Files are encrypted with 128-bit AES, which every PDF reader supports."),
           ("What if I forget the password?", "Nobody can open the file without it, including us, so keep it somewhere safe.")]),
 dict(id="compress-image", cat="image", name="Compress image", sym="shrink", desc="Shrink JPG, PNG and WebP images without visible quality loss.",
      button="Compress images", accept="image", multiple=True, title="Compress images online: JPG, PNG, WebP",
      steps=["Select one or more images.", "Choose quality and a maximum size.", "Press “Compress images” and download."],
      faq=[("Which format is smallest?", "WebP is usually smallest. JPG works everywhere. Automatic picks JPG for photos and keeps transparency when an image needs it.")]),
 dict(id="resize-image", cat="image", name="Resize image", sym="resize", desc="Change image dimensions by percentage or exact pixels.",
      button="Resize images", accept="image", multiple=True, title="Resize images online by pixels or percent",
      steps=["Select one or more images.", "Choose a percentage or an exact width and height.", "Press “Resize images” and download."],
      faq=[("Will resizing stretch my image?", "Not if “Keep proportions” is ticked. The other side adjusts automatically.")]),
 dict(id="convert-image", cat="image", name="Convert image", sym="swap", desc="Convert between JPG, PNG and WebP in seconds.",
      button="Convert images", accept="image", multiple=True, title="Convert images: PNG to JPG, JPG to PNG, WebP",
      steps=["Select one or more images.", "Choose JPG, PNG or WebP.", "Press “Convert images” and download."],
      faq=[("Can I convert WebP to JPG?", "Yes. Select your WebP images and choose JPG.")]),
]
for t in TOOLS:
    t.setdefault("multiple", False)
    t.setdefault("minFiles", 0)
TOOL = {t["id"]: t for t in TOOLS}

# ---------------------------------------------------------------- ads
AD_LABELS = {"tool_below": "Under the tool", "tool_bottom": "Above more tools", "home": "Between tool groups"}

def ad_unit(spot):
    if not ADS_ENABLED or not ADS_SPOTS_ON.get(spot):
        return ""
    if ADS_PREVIEW:
        return (f'<div class="ad-slot ad-preview wrap" aria-hidden="true"><p class="ad-label">Advertisement</p>'
                f'<div class="ad-box"><strong>Ad space</strong><span>{e(AD_LABELS[spot])}</span><code>{spot}</code></div></div>')
    slot = ADSENSE_SLOTS.get(spot, "")
    if not (ADSENSE_CLIENT and slot):
        return ""
    child = ' data-tag-for-age-treatment="1"' if ADS_CHILD_DIRECTED else ""
    return (f'<div class="ad-slot wrap"><p class="ad-label">Advertisement</p>'
            f'<ins class="adsbygoogle" style="display:block" data-ad-client="{e(ADSENSE_CLIENT)}" data-ad-slot="{e(slot)}" '
            f'data-ad-format="auto" data-full-width-responsive="true"{child}></ins>'
            f'<script>(adsbygoogle=window.adsbygoogle||[]).push({{}});</script></div>')

# ---------------------------------------------------------------- layout
def icon(t, size=44):
    c = CAT[t["cat"]]["color"]
    return (f'<svg class="doc-ico" width="{size}" height="{size}" viewBox="0 0 44 44" aria-hidden="true" style="--c:{c}">'
            f'<path class="doc" d="M9 3h18l9 9v27a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/>'
            f'<path class="fold" d="M27 3v7a2 2 0 0 0 2 2h7"/>'
            f'<g transform="translate(10 15) scale(1)" class="sym">{SYM[t["sym"]]}</g></svg>')

def page(title, body, base="", path="", desc=TAGLINE, extra_head="", scripts="", body_class=""):
    full = f"{title} | {SITE_NAME}" if title != SITE_NAME else f"{SITE_NAME}: {TAGLINE}"
    head = []
    if GOOGLE_SITE_VERIFICATION:
        head.append(f'<meta name="google-site-verification" content="{e(GOOGLE_SITE_VERIFICATION)}">')
    if SITE_URL:
        url = SITE_URL.rstrip("/") + "/" + ("" if path in ("", "index.html") else path)
        head.append(f'<link rel="canonical" href="{e(url)}"><meta property="og:url" content="{e(url)}">')
    if GOATCOUNTER_CODE:
        head.append(f'<script data-goatcounter="https://{e(GOATCOUNTER_CODE)}.goatcounter.com/count" async src="//gc.zgo.at/count.js"></script>')
    if ADSENSE_CLIENT and ADS_ENABLED and not ADS_PREVIEW:
        head.append(f'<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client={e(ADSENSE_CLIENT)}" crossorigin="anonymous"></script>')
    nav_groups = "".join(
        f'<div class="mega-col"><p class="mega-h" style="--c:{CAT[c]["color"]}">{e(CAT[c]["name"])}</p>'
        + "".join(f'<a href="{base}{t["id"]}.html">{e(t["name"])}</a>' for t in TOOLS if t["cat"] == c) + "</div>"
        for c in CAT)
    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{e(full)}</title>
<meta name="description" content="{e(desc)}">
<meta property="og:title" content="{e(full)}">
<meta property="og:description" content="{e(desc)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="{e(SITE_NAME)}">
<link rel="icon" href="{base}assets/img/favicon.svg" type="image/svg+xml">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,600;12..96,800&family=Instrument+Sans:wght@400;500;600&family=Caveat:wght@600&family=Dancing+Script:wght@600&family=Kalam:wght@400&display=swap" rel="stylesheet">
<link rel="stylesheet" href="{base}assets/css/style.css">
{chr(10).join(head)}
{extra_head}
</head>
<body class="{body_class}" data-base="{base}">
<script src="https://spsolutions.tech/sp-bar.js"></script>
<a class="skip" href="#main">Skip to content</a>
<header class="site-header">
  <div class="wrap header-inner">
    <a class="logo" href="{base}index.html"><img src="{base}assets/img/logo.svg" alt="" width="34" height="34"><span>{e(SITE_NAME)}</span></a>
    <nav class="site-nav" aria-label="Main">
      <details class="mega"><summary>All tools</summary><div class="mega-panel">{nav_groups}</div></details>
      <a href="{base}compress.html">Compress</a><a href="{base}merge.html">Merge</a><a href="{base}split.html">Split</a><a href="{base}jpg-to-pdf.html">JPG to PDF</a>
    </nav>
  </div>
</header>
<main id="main">
{body}
</main>
<footer class="site-footer">
  <div class="wrap footer-inner">
    <div class="footer-about">
      <p class="footer-logo"><img src="{base}assets/img/logo.svg" alt="" width="28" height="28"> {e(SITE_NAME)}</p>
      <p>{e(TAGLINE)}. Your files are processed on your own device and never uploaded.</p>
    </div>
    <div class="footer-links">{nav_groups}</div>
    <div class="footer-small"><a href="{base}about.html">About</a><a href="{base}privacy.html">Privacy policy</a><a href="{base}contact.html">Contact</a></div>
  </div>
</footer>
{scripts}
</body>
</html>
"""

def tile(t, base=""):
    return (f'<a class="tile" href="{base}{t["id"]}.html" style="--c:{CAT[t["cat"]]["color"]}" data-search="{e((t["name"] + " " + t["desc"] + " " + CAT[t["cat"]]["name"]).lower())}">'
            f'{icon(t)}<span class="tile-name">{e(t["name"])}</span><span class="tile-desc">{e(t["desc"])}</span></a>')

def build_home():
    groups = []
    for i, (c, info) in enumerate(CAT.items()):
        tiles = "".join(tile(t) for t in TOOLS if t["cat"] == c)
        groups.append(f'<section class="group" style="--c:{info["color"]}"><h2>{e(info["name"])}</h2><div class="tiles">{tiles}</div></section>')
        if i == 1:
            groups.append(ad_unit("home"))
    body = f"""
<section class="hero">
  <div class="wrap">
    <h1>PDF and image tools that never upload your files</h1>
    <p class="lede">Merge, split, compress, convert, sign and protect. Everything runs in your browser, so it's fast, free and private.</p>
    <div class="finder">
      <label for="find" class="sr">Find a tool</label>
      <input id="find" type="search" placeholder="What do you need to do? Try “compress” or “jpg”" autocomplete="off">
    </div>
    <ul class="promises">
      <li><strong>No uploads.</strong> Files stay on your device.</li>
      <li><strong>No sign-up.</strong> Open a tool and go.</li>
      <li><strong>No watermarks.</strong> Your files, untouched.</li>
    </ul>
  </div>
</section>
<div class="wrap home-groups" id="groups">{''.join(groups)}
<p class="no-match" id="no-match" hidden>No tool matches that. Try a simpler word like “pdf”, “image” or “page”.</p>
</div>
<script>
(function(){{var f=document.getElementById('find'),nm=document.getElementById('no-match');
f.addEventListener('input',function(){{var q=f.value.trim().toLowerCase(),any=false;
document.querySelectorAll('.group').forEach(function(g){{var vis=0;g.querySelectorAll('.tile').forEach(function(t){{var ok=!q||q.split(/\\s+/).every(function(w){{return t.dataset.search.indexOf(w)>=0}});t.hidden=!ok;if(ok)vis++;}});g.hidden=!vis;if(vis)any=true;}});
nm.hidden=any;}});}})();
</script>
"""
    return page(SITE_NAME, body, path="index.html", body_class="home",
                desc="Free online PDF and image tools: merge, split, compress, convert, sign, unlock and protect PDFs. Files never leave your device.")

def build_tool(t):
    c = CAT[t["cat"]]
    cfg = {k: t[k] for k in ("id", "button", "accept", "multiple", "minFiles")}
    cfg["zipName"] = None
    steps = "".join(f"<li>{e(s)}</li>" for s in t["steps"])
    faq = "".join(f'<details class="faq-item"><summary>{e(q)}</summary><p>{e(a)}</p></details>' for q, a in t["faq"])
    faq += ('<details class="faq-item"><summary>Are my files uploaded anywhere?</summary><p>No. This tool runs entirely in your web browser. '
            'Your files are never sent to a server, so they stay private. You can even use it offline once the page has loaded.</p></details>')
    same = [x for x in TOOLS if x["cat"] == t["cat"] and x["id"] != t["id"]]
    others = [x for x in TOOLS if x["cat"] != t["cat"]]
    related = (same + others)[:6]
    next_ids = {"merge": ["compress", "page-numbers", "protect"], "split": ["merge", "compress", "extract-pages"],
                "compress": ["merge", "protect", "pdf-to-jpg"], "jpg-to-pdf": ["compress", "merge", "page-numbers"]}.get(t["id"], [x["id"] for x in related[:3]])
    nexts = "".join(f'<a class="chip-link" href="{TOOL[i]["id"]}.html" style="--c:{CAT[TOOL[i]["cat"]]["color"]}">{e(TOOL[i]["name"])}</a>' for i in next_ids)
    pdf = t["accept"] == "pdf"
    needs_lib = pdf or t["id"] == "jpg-to-pdf"
    scripts = "\n".join([
        f'<script>window.TOOL_CONFIG={json.dumps(cfg)};</script>',
        '<script src="assets/vendor/jszip.min.js"></script>',
        '<script src="assets/vendor/pdf-lib.min.js"></script>' if needs_lib else "",
        '<script src="assets/vendor/pdf.js"></script>' if pdf else "",
        '<script src="assets/js/pdfcrypto.js"></script>' if pdf else "",
        '<script src="assets/js/core.js"></script>',
        '<script src="assets/js/tools.js"></script>',
    ])
    howto = {"@context": "https://schema.org", "@type": "HowTo", "name": f"How to use {t['name']}",
             "step": [{"@type": "HowToStep", "text": s} for s in t["steps"]]}
    faqld = {"@context": "https://schema.org", "@type": "FAQPage", "mainEntity": [
        {"@type": "Question", "name": q, "acceptedAnswer": {"@type": "Answer", "text": a}} for q, a in t["faq"]]}
    app_ld = {"@context": "https://schema.org", "@type": "WebApplication", "name": t["name"], "applicationCategory": "UtilitiesApplication",
              "operatingSystem": "Any (web browser)", "offers": {"@type": "Offer", "price": "0", "priceCurrency": "USD"}, "description": t["desc"]}
    ld = "".join(f'<script type="application/ld+json">{json.dumps(x)}</script>' for x in (app_ld, howto, faqld))
    body = f"""
<div class="tool-page" style="--c:{c['color']}">
  <section class="tool-head wrap">
    <a class="crumb" href="index.html">All tools</a>
    <div class="tool-title">{icon(t, 56)}<div><h1>{e(t['name'])}</h1><p class="lede">{e(t['desc'])}</p></div></div>
  </section>
  <section class="wrap"><div id="app" class="app"></div>
    <div id="next-tools" class="next-tools" hidden><p>Do more with your file:</p>{nexts}</div>
  </section>
  {ad_unit('tool_below')}
  <section class="wrap info">
    <div class="howto"><h2>How to use {e(t['name'])}</h2><ol class="steps">{steps}</ol></div>
    <div class="faq"><h2>Questions</h2>{faq}</div>
  </section>
  {ad_unit('tool_bottom')}
  <section class="wrap more"><h2>More tools</h2><div class="tiles">{''.join(tile(x) for x in related)}</div></section>
</div>
"""
    return page(t["title"], body, path=f"{t['id']}.html", desc=t["desc"] + " Free, no sign-up, and your files never leave your device.",
                extra_head=ld, scripts=scripts, body_class="tool")

def build_static(name, title):
    body = (SRC / "pages" / name).read_text(encoding="utf-8")
    body = body.replace("{{SITE_NAME}}", e(SITE_NAME)).replace("{{CONTACT_EMAIL}}", e(CONTACT_EMAIL))
    body = body.replace("{{ANALYTICS}}", ANALYTICS_TXT if GOATCOUNTER_CODE else "")
    body = body.replace("{{ADS}}", ADS_TXT if ADSENSE_CLIENT and ADS_ENABLED else "")
    body = body.replace("{{TOOL_COUNT}}", str(len(TOOLS)))
    return page(title, body, path=name)

ANALYTICS_TXT = """<section><h2>Visitor statistics</h2><p>We count visits with GoatCounter, a privacy-friendly service that doesn't use cookies or track you across sites. It records which pages are viewed, the referring site, browser type, screen size and country, plus which tools are used (never the files themselves).</p></section>"""
ADS_TXT = """<section><h2>Advertising</h2><p>This site shows ads from Google AdSense to keep the tools free. Google and its partners may use cookies to show ads based on your visits to this and other websites. Learn more at <a href="https://policies.google.com/technologies/partner-sites" rel="noopener">how Google uses information from sites that use its services</a>, and change ad personalization at <a href="https://adssettings.google.com" rel="noopener">Google Ad Settings</a>. Visitors in Europe and the UK are asked for consent first.</p></section>"""

# ---------------------------------------------------------------- main
def parse_args():
    global ADS_ENABLED, ADS_PREVIEW
    spots = list(ADS_SPOTS_ON)
    ap = argparse.ArgumentParser(description="Build the SP Toolbox website into ./docs")
    ap.add_argument("--no-ads", action="store_true", help="turn every ad off for this build")
    ap.add_argument("--preview", action="store_true", help="show dashed 'Ad space' boxes instead of real ads")
    ap.add_argument("--only", metavar="SPOTS", help="comma list: ads only in these spots, e.g. --only tool_below")
    ap.add_argument("--disable", metavar="SPOTS", help="comma list: turn these spots off")
    a = ap.parse_args()
    def lst(v):
        out = [x.strip() for x in (v or "").split(",") if x.strip()]
        bad = [x for x in out if x not in spots]
        if bad:
            ap.error(f"unknown spot(s): {', '.join(bad)}. Valid spots: {', '.join(spots)}")
        return out
    if a.no_ads: ADS_ENABLED = False
    if a.preview: ADS_PREVIEW = True
    if a.only is not None:
        keep = lst(a.only)
        for k in spots: ADS_SPOTS_ON[k] = k in keep
    for k in lst(a.disable): ADS_SPOTS_ON[k] = False

def main():
    parse_args()
    if OUT.exists():
        shutil.rmtree(OUT)
    OUT.mkdir()
    shutil.copytree(SRC / "assets", OUT / "assets")
    (OUT / ".nojekyll").write_text("")
    (OUT / "index.html").write_text(build_home(), encoding="utf-8")
    for t in TOOLS:
        (OUT / f"{t['id']}.html").write_text(build_tool(t), encoding="utf-8")
    for name, title in [("about.html", "About"), ("privacy.html", "Privacy policy"), ("contact.html", "Contact"), ("404.html", "Page not found")]:
        (OUT / name).write_text(build_static(name, title), encoding="utf-8")
    if SITE_URL:
        u = SITE_URL.rstrip("/")
        urls = [""] + [f"{t['id']}.html" for t in TOOLS] + ["about.html", "privacy.html", "contact.html"]
        (OUT / "sitemap.xml").write_text('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
            + "\n".join(f"  <url><loc>{u}/{x}</loc></url>" for x in urls) + "\n</urlset>\n", encoding="utf-8")
    print(f"Built {len(TOOLS)} tools into {OUT}")
    if not ADS_ENABLED:
        print("  Ads: OFF")
    else:
        mode = "PREVIEW boxes" if ADS_PREVIEW else ("live" if ADSENSE_CLIENT else "no publisher ID")
        print(f"  Ads: {mode}")
        for k, on in ADS_SPOTS_ON.items():
            print(f"    {k:<12} {'off' if not on else ('on' if ADS_PREVIEW or ADSENSE_SLOTS.get(k) else 'on, but no slot ID')}")

if __name__ == "__main__":
    main()
