/* Tool behaviors. Each tool gets a ctx from core.js with helpers and state. */
(function () {
  "use strict";
  var L = window.PDFLib;
  var TOOLS = {};

  /* ---------- shared helpers ---------- */
  function newDoc() { return L.PDFDocument.create(); }
  async function saveDoc(doc, opts) { return doc.save(Object.assign({ useObjectStreams: true }, opts || {})); }
  function out(name, bytes, extra) { return Object.assign({ name: name, blob: new Blob([bytes], { type: "application/pdf" }) }, extra || {}); }
  async function copyInto(dst, src, indices) {
    var pages = await dst.copyPages(src, indices);
    pages.forEach(function (p) { dst.addPage(p); });
    return pages;
  }
  function hexToRgb(hex) {
    var n = parseInt(hex.slice(1), 16);
    return L.rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
  }
  function box(page) {
    try { return page.getCropBox(); } catch (e) { var s = page.getSize(); return { x: 0, y: 0, width: s.width, height: s.height }; }
  }
  function canEncode(font, text) { try { font.encodeText(text); return true; } catch (e) { return false; } }
  function canvasBlob(canvas, type, q) { return new Promise(function (r) { canvas.toBlob(r, type, q); }); }
  function rangesText(ctx, label, hint) {
    return ctx.Opt.text(label, "", { placeholder: "e.g. 1-3, 5, 8-10", hint: hint });
  }
  function selectFromText(ctx, field) {
    var groups = ctx.parseRanges(field.get(), ctx.state.pages.length), want = {};
    groups.forEach(function (g) { g.forEach(function (i) { want[i] = 1; }); });
    ctx.state.pages.forEach(function (p) { p.sel = !!want[p.i]; });
    ctx.refresh();
  }
  function rangeSelector(ctx, label) {
    var field = rangesText(ctx, label);
    var btn = ctx.h("button", { type: "button", class: "btn btn-ghost btn-small", text: "Select these pages", onclick: function () {
      try { selectFromText(ctx, field); ctx.status.textContent = ""; } catch (e) { ctx.status.textContent = e.message; ctx.status.className = "status error"; }
    } });
    field.appendChild(btn);
    field.input.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); btn.click(); } });
    return field;
  }
  function pct(a, b) { return b ? Math.round((1 - a / b) * 100) : 0; }

  /* =================== ORGANIZE =================== */
  TOOLS.merge = {
    options: function (ctx) {
      ctx.optsBox.append(ctx.Opt.note("Files are combined in the order shown. Drag them or use the arrows to change the order."));
    },
    run: async function (ctx) {
      var files = ctx.state.files;
      if (files.length < 2) throw new Error("Add at least two PDF files to merge.");
      var dst = await newDoc();
      for (var i = 0; i < files.length; i++) {
        ctx.progress("Adding " + files[i].name + " (" + (i + 1) + " of " + files.length + ")…");
        var src = await ctx.loadPdf(files[i]);
        await copyInto(dst, src, src.getPageIndices());
      }
      ctx.progress("Saving…");
      return [out("merged.pdf", await saveDoc(dst))];
    },
    summary: function (o, inS, outS) { return ToolCore.fmtSize(outS); }
  };

  TOOLS.split = {
    options: function (ctx) {
      var O = ctx.Opt;
      ctx.opt = {
        mode: O.radio("How to split", "mode", [["each", "Every page", "One PDF per page"], ["ranges", "Custom ranges", "You choose the pages"], ["chunks", "Fixed size", "Every N pages"]], "each"),
        ranges: rangesText(ctx, "Page ranges", "Each range becomes its own PDF. Example: 1-3, 4-6, 7-"),
        n: O.number("Pages per file", 2, 1, 9999)
      };
      ctx.optsBox.append(ctx.opt.mode, ctx.opt.ranges, ctx.opt.n);
      function show() { var m = ctx.opt.mode.get(); ctx.opt.ranges.hidden = m !== "ranges"; ctx.opt.n.hidden = m !== "chunks"; }
      ctx.opt.mode.onChange(show); show();
    },
    pages: { mode: "view", hint: "Choose how to split in the options." },
    renderMain: function (ctx) { viewPages(ctx); },
    run: async function (ctx) {
      var src = await ctx.loadPdf(ctx.state.files[0]), total = src.getPageCount(), m = ctx.opt.mode.get(), groups = [];
      if (m === "each") for (var i = 0; i < total; i++) groups.push([i]);
      else if (m === "ranges") groups = ctx.parseRanges(ctx.opt.ranges.get(), total);
      else {
        var n = Math.max(1, Math.floor(ctx.opt.n.get() || 1));
        for (var s = 0; s < total; s += n) { var g = []; for (var k = s; k < Math.min(total, s + n); k++) g.push(k); groups.push(g); }
      }
      if (groups.length > 1000) throw new Error("That would make more than 1,000 files. Try a larger page count per file.");
      var base = ctx.baseName(ctx.state.files[0].name), res = [];
      for (var j = 0; j < groups.length; j++) {
        ctx.progress("Making file " + (j + 1) + " of " + groups.length + "…");
        var dst = await newDoc();
        await copyInto(dst, src, groups[j]);
        var a = groups[j][0] + 1, b = groups[j][groups[j].length - 1] + 1;
        res.push(out(base + "_page" + (a === b ? "_" + a : "s_" + a + "-" + b) + ".pdf", await saveDoc(dst)));
        if (j % 10 === 9) await ctx.tick();
      }
      return res;
    }
  };

  // read-only page preview (used by split and others)
  function viewPages(ctx) {
    var grid = ctx.h("ol", { class: "pages pages-view" });
    ctx.state.pages.forEach(function (p) {
      var c = ctx.h("canvas", { width: 120, height: 160 });
      grid.appendChild(ctx.h("li", { class: "page" }, [ctx.h("div", { class: "page-face" }, [ctx.h("div", { class: "page-canvas" }, [c])]), ctx.h("p", { class: "page-num", text: String(p.i + 1) })]));
      ctx.lazy(c, function () { ctx.renderThumb(ctx.state.pdf, p.i + 1, c, 120); });
    });
    ctx.main.appendChild(grid);
  }

  TOOLS["remove-pages"] = {
    pages: { mode: "select", tick: "✕", hint: "Click the pages you want to remove." },
    options: function (ctx) { ctx.optsBox.append(rangeSelector(ctx, "Or type the pages to remove")); },
    run: async function (ctx) {
      var keep = ctx.state.pages.filter(function (p) { return !p.sel; }).map(function (p) { return p.i; });
      if (keep.length === ctx.state.pages.length) throw new Error("Click at least one page to remove.");
      if (!keep.length) throw new Error("You can't remove every page. Leave at least one.");
      var src = await ctx.loadPdf(ctx.state.files[0]), dst = await newDoc();
      await copyInto(dst, src, keep);
      return [out(ctx.baseName(ctx.state.files[0].name) + "_edited.pdf", await saveDoc(dst))];
    },
    summary: function (o, i, s) { return ToolCore.fmtSize(s); }
  };

  TOOLS["extract-pages"] = {
    pages: { mode: "select", hint: "Click the pages you want to keep." },
    options: function (ctx) {
      ctx.opt = { as: ctx.Opt.radio("Save as", "as", [["one", "One PDF", "All chosen pages together"], ["each", "Separate PDFs", "One file per page"]], "one") };
      ctx.optsBox.append(rangeSelector(ctx, "Or type the pages to extract"), ctx.opt.as);
    },
    run: async function (ctx) {
      var sel = ctx.state.pages.filter(function (p) { return p.sel; }).map(function (p) { return p.i; });
      if (!sel.length) throw new Error("Click at least one page to extract.");
      var src = await ctx.loadPdf(ctx.state.files[0]), base = ctx.baseName(ctx.state.files[0].name);
      if (ctx.opt.as.get() === "one") {
        var dst = await newDoc(); await copyInto(dst, src, sel);
        return [out(base + "_extracted.pdf", await saveDoc(dst))];
      }
      var res = [];
      for (var i = 0; i < sel.length; i++) {
        var d = await newDoc(); await copyInto(d, src, [sel[i]]);
        res.push(out(base + "_page_" + (sel[i] + 1) + ".pdf", await saveDoc(d)));
      }
      return res;
    }
  };

  async function rebuild(ctx, suffix) {
    var src = await ctx.loadPdf(ctx.state.files[0]), dst = await newDoc();
    var list = ctx.state.pages.filter(function (p) { return !p.del; });
    if (!list.length) throw new Error("Every page is marked for deletion. Restore at least one page.");
    var copied = await dst.copyPages(src, list.map(function (p) { return p.i; }));
    copied.forEach(function (pg, k) {
      var r = list[k].rot;
      if (r) pg.setRotation(L.degrees((pg.getRotation().angle + r) % 360));
      dst.addPage(pg);
    });
    return [out(ctx.baseName(ctx.state.files[0].name) + suffix + ".pdf", await saveDoc(dst))];
  }
  TOOLS.organize = {
    pages: { mode: "organize", hint: "Drag pages to reorder, or use the buttons under each page." },
    options: function (ctx) { ctx.optsBox.append(ctx.Opt.note("Changes are only applied when you save. Deleted pages are greyed out and can be restored.")); },
    run: function (ctx) { return rebuild(ctx, "_organized"); }
  };
  TOOLS.rotate = {
    pages: { mode: "rotate", hint: "Click a page to rotate it 90° clockwise." },
    options: function (ctx) { ctx.optsBox.append(ctx.Opt.note("Rotate single pages by clicking them, or every page with the buttons above the pages.")); },
    run: function (ctx) {
      if (!ctx.state.pages.some(function (p) { return p.rot; })) throw new Error("Click a page or use “Rotate all” first.");
      return rebuild(ctx, "_rotated");
    }
  };

  /* =================== OPTIMIZE =================== */
  function unpredict(data, params, width, comps) {
    var pred = params ? (params.lookup(L.PDFName.of("Predictor")) || { asNumber: function () { return 1; } }).asNumber() : 1;
    if (pred < 10) return pred === 1 ? data : null;
    var cols = params.lookup(L.PDFName.of("Columns")); cols = cols ? cols.asNumber() : width;
    var colors = params.lookup(L.PDFName.of("Colors")); colors = colors ? colors.asNumber() : comps;
    var bpp = colors, row = cols * colors, rows = Math.floor(data.length / (row + 1));
    var outB = new Uint8Array(rows * row), prev = new Uint8Array(row);
    for (var y = 0; y < rows; y++) {
      var f = data[y * (row + 1)], src = data.subarray(y * (row + 1) + 1, (y + 1) * (row + 1)), cur = outB.subarray(y * row, (y + 1) * row);
      for (var x = 0; x < row; x++) {
        var a = x >= bpp ? cur[x - bpp] : 0, b = prev[x], c = x >= bpp ? prev[x - bpp] : 0, v = src[x];
        if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
        else if (f === 4) { var p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
        cur[x] = v & 255;
      }
      prev = cur;
    }
    return outB;
  }
  function filters(dict) {
    var f = dict.lookup(L.PDFName.of("Filter"));
    if (!f) return [];
    if (f instanceof L.PDFName) return [f.asString().slice(1)];
    var r = []; for (var i = 0; i < f.size(); i++) r.push(f.lookup(i).asString().slice(1)); return r;
  }
  function components(dict, ctx) {
    var cs = dict.lookup(L.PDFName.of("ColorSpace"));
    if (!cs) return 0;
    if (cs instanceof L.PDFName) { var n = cs.asString(); return n === "/DeviceRGB" || n === "/CalRGB" ? 3 : n === "/DeviceGray" || n === "/CalGray" ? 1 : n === "/DeviceCMYK" ? 4 : 0; }
    if (cs instanceof L.PDFArray) {
      var kind = cs.lookup(0).asString();
      if (kind === "/ICCBased") { var s = cs.lookup(1); var N = s && s.dict && s.dict.lookup(L.PDFName.of("N")); return N ? N.asNumber() : 0; }
      if (kind === "/CalRGB") return 3;
      if (kind === "/CalGray") return 1;
    }
    return 0;
  }
  var LEVELS = { low: { q: 0.85, max: 2400, label: "Light" }, medium: { q: 0.7, max: 1700, label: "Recommended" }, high: { q: 0.5, max: 1100, label: "Strong" } };
  async function compressPdf(ctx, bytes, level) {
    var cfg = LEVELS[level];
    var doc = await L.PDFDocument.load(bytes, { updateMetadata: false });
    var c = doc.context, objs = c.enumerateIndirectObjects(), done = 0, imgs = 0;
    var canvas = document.createElement("canvas"), g = canvas.getContext("2d");
    for (var k = 0; k < objs.length; k++) {
      var ref = objs[k][0], obj = objs[k][1];
      if (!(obj instanceof L.PDFRawStream)) continue;
      var d = obj.dict, st = d.lookup(L.PDFName.of("Subtype"));
      if (!st || st.asString() !== "/Image") continue;
      imgs++;
      try {
        if (d.lookup(L.PDFName.of("ImageMask")) || d.lookup(L.PDFName.of("Mask")) || d.lookup(L.PDFName.of("Decode"))) continue;
        var w = d.lookup(L.PDFName.of("Width")).asNumber(), hgt = d.lookup(L.PDFName.of("Height")).asNumber();
        var bpcO = d.lookup(L.PDFName.of("BitsPerComponent")), bpc = bpcO ? bpcO.asNumber() : 8;
        if (w * hgt < 40000) continue;
        var fl = filters(d), comps = components(d, c), bmp = null, last = fl[fl.length - 1];
        var SIMPLE = { FlateDecode: 1, ASCII85Decode: 1, ASCIIHexDecode: 1, LZWDecode: 1, RunLengthDecode: 1 };
        var prefix = fl.slice(0, -1);
        if (!fl.length || !prefix.every(function (f) { return SIMPLE[f]; })) continue;
        var parms = d.lookup(L.PDFName.of("DecodeParms"));
        if (parms instanceof L.PDFArray) parms = parms.lookup(parms.size() - 1);
        if (parms && !(parms instanceof L.PDFDict)) parms = null;
        if (last === "DCTDecode") {
          if (comps === 4) continue;
          var jbytes = obj.getContents();
          if (prefix.length) {
            var pd = d.clone(c);
            pd.set(L.PDFName.of("Filter"), c.obj(prefix));
            pd.delete(L.PDFName.of("DecodeParms"));
            jbytes = L.decodePDFRawStream(L.PDFRawStream.of(pd, jbytes)).decode();
          }
          bmp = await createImageBitmap(new Blob([jbytes], { type: "image/jpeg" }));
        } else if (SIMPLE[last] && bpc === 8 && (comps === 1 || comps === 3)) {
          var raw = L.decodePDFRawStream(obj).decode();
          if (last === "FlateDecode" || last === "LZWDecode") raw = unpredict(raw, parms, w, comps);
          if (!raw || raw.length < w * hgt * comps) continue;
          var id = new ImageData(w, hgt), px = id.data;
          for (var i = 0, j = 0; i < w * hgt; i++) {
            if (comps === 3) { px[j] = raw[i * 3]; px[j + 1] = raw[i * 3 + 1]; px[j + 2] = raw[i * 3 + 2]; }
            else { px[j] = px[j + 1] = px[j + 2] = raw[i]; }
            px[j + 3] = 255; j += 4;
          }
          bmp = await createImageBitmap(id);
        } else continue;
        var scale = Math.min(1, cfg.max / Math.max(w, hgt));
        var nw = Math.max(1, Math.round(w * scale)), nh = Math.max(1, Math.round(hgt * scale));
        canvas.width = nw; canvas.height = nh;
        g.fillStyle = "#fff"; g.fillRect(0, 0, nw, nh);
        g.drawImage(bmp, 0, 0, nw, nh);
        if (bmp.close) bmp.close();
        var jpg = new Uint8Array(await (await canvasBlob(canvas, "image/jpeg", cfg.q)).arrayBuffer());
        if (jpg.length >= obj.getContents().length * 0.92) continue;
        var nd = d.clone(c);
        nd.set(L.PDFName.of("Width"), L.PDFNumber.of(nw));
        nd.set(L.PDFName.of("Height"), L.PDFNumber.of(nh));
        nd.set(L.PDFName.of("Filter"), L.PDFName.of("DCTDecode"));
        nd.set(L.PDFName.of("ColorSpace"), L.PDFName.of("DeviceRGB"));
        nd.set(L.PDFName.of("BitsPerComponent"), L.PDFNumber.of(8));
        nd.delete(L.PDFName.of("DecodeParms"));
        c.assign(ref, L.PDFRawStream.of(nd, jpg));
        done++;
      } catch (e) { if (window.console) console.warn("Skipped an image:", e); }
      if (imgs % 5 === 0) { ctx.progress("Compressing images… " + imgs + " checked"); await ctx.tick(); }
    }
    ctx.progress("Saving…");
    var res = await doc.save({ useObjectStreams: true });
    return { bytes: res.length < bytes.length ? res : bytes, images: imgs, changed: done };
  }
  TOOLS.compress = {
    options: function (ctx) {
      ctx.opt = { level: ctx.Opt.radio("Compression", "level", [["low", "Light", "Best quality, smaller savings"], ["medium", "Recommended", "Good quality, good savings"], ["high", "Strong", "Smallest file, lower image quality"]], "medium") };
      ctx.optsBox.append(ctx.opt.level, ctx.Opt.note("Text stays sharp and selectable. Savings come mostly from photos and scanned pages."));
    },
    run: async function (ctx) {
      var res = [];
      for (var i = 0; i < ctx.state.files.length; i++) {
        var f = ctx.state.files[i];
        ctx.progress("Compressing " + f.name + "…");
        var r = await compressPdf(ctx, await ctx.pdfBytes(f), ctx.opt.level.get());
        res.push(out(ctx.baseName(f.name) + "_compressed.pdf", r.bytes, { before: f.size }));
      }
      return res;
    },
    doneTitle: function (o) {
      var b = o.reduce(function (s, r) { return s + r.before; }, 0), a = o.reduce(function (s, r) { return s + r.blob.size; }, 0);
      var p = pct(a, b);
      return p > 0 ? "Your PDF is " + p + "% smaller" : "This PDF is already well compressed";
    },
    summary: function (o, inS, outS) { return ToolCore.fmtSize(inS) + " → " + ToolCore.fmtSize(outS); }
  };

  /* =================== CONVERT =================== */
  function jpegOrientation(b) {
    if (b[0] !== 0xFF || b[1] !== 0xD8) return 1;
    var i = 2;
    while (i < b.length - 10) {
      if (b[i] !== 0xFF) return 1;
      var m = b[i + 1], len = (b[i + 2] << 8) | b[i + 3];
      if (m === 0xE1 && b[i + 4] === 0x45 && b[i + 5] === 0x78) {
        var t = i + 10, le = b[t] === 0x49;
        var r16 = function (o) { return le ? b[o] | (b[o + 1] << 8) : (b[o] << 8) | b[o + 1]; };
        var r32 = function (o) { return le ? (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) : ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]); };
        var ifd = t + r32(t + 4), n = r16(ifd);
        for (var k = 0; k < n; k++) { var e = ifd + 2 + k * 12; if (r16(e) === 0x0112) return r16(e + 8); }
        return 1;
      }
      i += 2 + len;
    }
    return 1;
  }
  async function imageToCanvas(file, maxW, maxH) {
    var bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    var s = Math.min(1, (maxW || Infinity) / bmp.width, (maxH || Infinity) / bmp.height);
    var c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(bmp.width * s)); c.height = Math.max(1, Math.round(bmp.height * s));
    c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
    if (bmp.close) bmp.close();
    return c;
  }
  var SIZES = { a4: [595.28, 841.89], letter: [612, 792] };
  TOOLS["jpg-to-pdf"] = {
    options: function (ctx) {
      var O = ctx.Opt;
      ctx.opt = {
        size: O.radio("Page size", "size", [["fit", "Same as image"], ["a4", "A4"], ["letter", "US Letter"]], "a4"),
        orient: O.radio("Orientation", "orient", [["auto", "Auto"], ["portrait", "Portrait"], ["landscape", "Landscape"]], "auto"),
        margin: O.radio("Margin", "margin", [["0", "None"], ["20", "Small"], ["48", "Large"]], "20")
      };
      ctx.optsBox.append(ctx.opt.size, ctx.opt.orient, ctx.opt.margin, O.note("Images appear in the order shown, one per page."));
      function show() { var fit = ctx.opt.size.get() === "fit"; ctx.opt.orient.hidden = fit; }
      ctx.opt.size.onChange(show); show();
    },
    run: async function (ctx) {
      var doc = await newDoc(), files = ctx.state.files;
      var size = ctx.opt.size.get(), orient = ctx.opt.orient.get(), margin = +ctx.opt.margin.get();
      for (var i = 0; i < files.length; i++) {
        ctx.progress("Adding image " + (i + 1) + " of " + files.length + "…");
        var f = files[i], bytes = await ctx.readBytes(f), img;
        if (f.type === "image/jpeg" && jpegOrientation(bytes) <= 1) img = await doc.embedJpg(bytes);
        else if (f.type === "image/png") img = await doc.embedPng(bytes);
        else {
          var cv = await imageToCanvas(f);
          var isJpg = f.type === "image/jpeg";
          var b = new Uint8Array(await (await canvasBlob(cv, isJpg ? "image/jpeg" : "image/png", 0.92)).arrayBuffer());
          img = isJpg ? await doc.embedJpg(b) : await doc.embedPng(b);
        }
        var iw = img.width, ih = img.height, pw, ph;
        if (size === "fit") { pw = iw * 0.75 + margin * 2; ph = ih * 0.75 + margin * 2; }
        else {
          var s = SIZES[size], land = orient === "landscape" || (orient === "auto" && iw > ih);
          pw = land ? s[1] : s[0]; ph = land ? s[0] : s[1];
        }
        var page = doc.addPage([pw, ph]);
        var aw = pw - margin * 2, ah = ph - margin * 2, sc = Math.min(aw / iw, ah / ih);
        if (size === "fit") sc = 0.75;
        var dw = iw * sc, dh = ih * sc;
        page.drawImage(img, { x: (pw - dw) / 2, y: (ph - dh) / 2, width: dw, height: dh });
        await ctx.tick();
      }
      ctx.progress("Saving…");
      return [out(files.length === 1 ? ctx.baseName(files[0].name) + ".pdf" : "images.pdf", await saveDoc(doc))];
    }
  };

  TOOLS["pdf-to-jpg"] = {
    options: function (ctx) {
      var O = ctx.Opt;
      ctx.opt = {
        fmt: O.radio("Image format", "fmt", [["jpg", "JPG", "Smaller files"], ["png", "PNG", "Sharper text, bigger files"]], "jpg"),
        dpi: O.radio("Quality", "dpi", [["72", "Screen", "72 DPI"], ["150", "Standard", "150 DPI"], ["300", "Print", "300 DPI"]], "150"),
        pages: rangesText(ctx, "Pages (leave empty for all)")
      };
      ctx.optsBox.append(ctx.opt.fmt, ctx.opt.dpi, ctx.opt.pages);
    },
    pages: { mode: "view" },
    renderMain: function (ctx) { viewPages(ctx); },
    run: async function (ctx) {
      var pdf = ctx.state.pdf, total = pdf.numPages, list = [];
      var txt = ctx.opt.pages.get().trim();
      if (txt) ctx.parseRanges(txt, total).forEach(function (g) { list = list.concat(g); });
      else for (var i = 0; i < total; i++) list.push(i);
      var png = ctx.opt.fmt.get() === "png", dpi = +ctx.opt.dpi.get(), base = ctx.baseName(ctx.state.files[0].name), res = [];
      var canvas = document.createElement("canvas"), g = canvas.getContext("2d");
      for (var k = 0; k < list.length; k++) {
        ctx.progress("Converting page " + (list[k] + 1) + " (" + (k + 1) + " of " + list.length + ")…");
        var page = await pdf.getPage(list[k] + 1), v1 = page.getViewport({ scale: 1 });
        var scale = dpi / 72, maxPx = 4800 * 4800;
        if (v1.width * v1.height * scale * scale > maxPx) scale = Math.sqrt(maxPx / (v1.width * v1.height));
        var vp = page.getViewport({ scale: scale });
        canvas.width = Math.round(vp.width); canvas.height = Math.round(vp.height);
        g.fillStyle = "#fff"; g.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: g, viewport: vp }).promise;
        var blob = await canvasBlob(canvas, png ? "image/png" : "image/jpeg", 0.9);
        res.push({ name: base + "_page_" + (list[k] + 1) + (png ? ".png" : ".jpg"), blob: blob });
        page.cleanup();
      }
      return res;
    }
  };

  TOOLS["pdf-to-text"] = {
    options: function (ctx) { ctx.optsBox.append(ctx.Opt.note("Works with PDFs that contain real text. Scanned pages are pictures, so they have no text to extract.")); },
    pages: { mode: "view" },
    renderMain: function (ctx) { viewPages(ctx); },
    run: async function (ctx) {
      var pdf = ctx.state.pdf, parts = [];
      for (var i = 1; i <= pdf.numPages; i++) {
        ctx.progress("Reading page " + i + " of " + pdf.numPages + "…");
        var tc = await (await pdf.getPage(i)).getTextContent(), s = "";
        tc.items.forEach(function (it) { s += it.str + (it.hasEOL ? "\n" : (it.str && !/\s$/.test(it.str) ? " " : "")); });
        parts.push("--- Page " + i + " ---\n" + s.replace(/[ \t]+\n/g, "\n").trim());
      }
      var text = parts.join("\n\n");
      var chars = text.replace(/--- Page \d+ ---/g, "").replace(/\s/g, "").length;
      var ta = ctx.h("textarea", { class: "text-preview", readonly: true, "aria-label": "Extracted text" });
      ta.value = chars ? text : "No text was found. This PDF is probably scanned images.";
      var copy = ctx.h("button", { type: "button", class: "btn btn-ghost btn-small", text: "Copy text", onclick: function () { navigator.clipboard.writeText(ta.value).then(function () { copy.textContent = "Copied"; }); } });
      var prev = ctx.h("div", { class: "preview-box" }, [copy, ta]);
      return [{ name: ctx.baseName(ctx.state.files[0].name) + ".txt", blob: new Blob([text], { type: "text/plain;charset=utf-8" }), label: "TXT", preview: prev }];
    }
  };

  /* =================== EDIT =================== */
  var POSITIONS = [["bc", "Bottom center"], ["br", "Bottom right"], ["bl", "Bottom left"], ["tc", "Top center"], ["tr", "Top right"], ["tl", "Top left"]];
  TOOLS["page-numbers"] = {
    options: function (ctx) {
      var O = ctx.Opt;
      ctx.opt = {
        pos: O.select("Position", POSITIONS, "bc"),
        fmt: O.select("Format", [["n", "1"], ["page", "Page 1"], ["of", "Page 1 of 10"], ["slash", "1 / 10"]], "n"),
        start: O.number("First number", 1, 0, 99999),
        size: O.range("Font size", 11, 6, 28, 1, function (v) { return v + " pt"; }),
        skip: O.check("Don't number the first page", false)
      };
      for (var k in ctx.opt) ctx.optsBox.append(ctx.opt[k]);
    },
    run: async function (ctx) {
      var doc = await ctx.loadPdf(ctx.state.files[0]), font = await doc.embedFont(L.StandardFonts.Helvetica);
      var pages = doc.getPages(), pos = ctx.opt.pos.get(), fmt = ctx.opt.fmt.get(), size = ctx.opt.size.get();
      var skip = ctx.opt.skip.get(), n = ctx.opt.start.get() || 0, total = pages.length - (skip ? 1 : 0) + n - 1;
      pages.forEach(function (p, i) {
        if (skip && i === 0) return;
        var num = n++, t = fmt === "n" ? String(num) : fmt === "page" ? "Page " + num : fmt === "of" ? "Page " + num + " of " + total : num + " / " + total;
        var b = box(p), w = font.widthOfTextAtSize(t, size), m = 28;
        var x = pos[1] === "c" ? b.x + (b.width - w) / 2 : pos[1] === "r" ? b.x + b.width - m - w : b.x + m;
        var y = pos[0] === "b" ? b.y + m - size / 3 : b.y + b.height - m - size * 0.7;
        p.drawText(t, { x: x, y: y, size: size, font: font, color: L.rgb(0.15, 0.15, 0.15) });
      });
      return [out(ctx.baseName(ctx.state.files[0].name) + "_numbered.pdf", await saveDoc(doc))];
    }
  };

  TOOLS.watermark = {
    options: function (ctx) {
      var O = ctx.Opt;
      ctx.opt = {
        text: O.text("Watermark text", "CONFIDENTIAL", { maxlength: 80 }),
        size: O.range("Text size", 60, 12, 160, 2, function (v) { return v + " pt"; }),
        opacity: O.range("Opacity", 25, 5, 100, 5, function (v) { return v + "%"; }),
        color: O.color("Color", "#d23b3b"),
        angle: O.radio("Angle", "angle", [["45", "Diagonal"], ["0", "Horizontal"]], "45"),
        layout: O.radio("Layout", "layout", [["center", "Once, centered"], ["tile", "Repeated"]], "center")
      };
      for (var k in ctx.opt) ctx.optsBox.append(ctx.opt[k]);
    },
    run: async function (ctx) {
      var text = ctx.opt.text.get().trim();
      if (!text) throw new Error("Type the watermark text first.");
      var doc = await ctx.loadPdf(ctx.state.files[0]), font = await doc.embedFont(L.StandardFonts.HelveticaBold);
      var size = ctx.opt.size.get(), op = ctx.opt.opacity.get() / 100, color = ctx.opt.color.get(), ang = +ctx.opt.angle.get(), tile = ctx.opt.layout.get() === "tile";
      var rad = ang * Math.PI / 180, vector = canEncode(font, text), img = null, w, hgt;
      if (vector) { w = font.widthOfTextAtSize(text, size); hgt = size; }
      else { // any language: draw the text as an image
        var c = document.createElement("canvas"), g = c.getContext("2d"), px = size * 4;
        g.font = "bold " + px + "px sans-serif"; var tw = Math.ceil(g.measureText(text).width);
        c.width = tw + 8; c.height = Math.ceil(px * 1.3);
        g.font = "bold " + px + "px sans-serif"; g.fillStyle = color; g.textBaseline = "middle"; g.fillText(text, 4, c.height / 2);
        img = await doc.embedPng(new Uint8Array(await (await canvasBlob(c, "image/png")).arrayBuffer()));
        w = c.width / 4; hgt = c.height / 4;
      }
      function stamp(p, cx, cy) {
        var x = cx - (w / 2) * Math.cos(rad) + (hgt / 3) * Math.sin(rad), y = cy - (w / 2) * Math.sin(rad) - (hgt / 3) * Math.cos(rad);
        if (vector) p.drawText(text, { x: x, y: y, size: size, font: font, color: hexToRgb(color), opacity: op, rotate: L.degrees(ang) });
        else p.drawImage(img, { x: cx - (w / 2) * Math.cos(rad) + (hgt / 2) * Math.sin(rad), y: cy - (w / 2) * Math.sin(rad) - (hgt / 2) * Math.cos(rad), width: w, height: hgt, opacity: op, rotate: L.degrees(ang) });
      }
      doc.getPages().forEach(function (p) {
        var b = box(p);
        if (!tile) { stamp(p, b.x + b.width / 2, b.y + b.height / 2); return; }
        var stepX = Math.max(w * Math.abs(Math.cos(rad)) + size * 2, 150), stepY = Math.max(w * Math.abs(Math.sin(rad)) + size * 2.5, size * 3);
        for (var y = b.y + stepY / 2, row = 0; y < b.y + b.height + stepY; y += stepY, row++)
          for (var x = b.x + (row % 2 ? stepX / 2 : 0); x < b.x + b.width + stepX; x += stepX) stamp(p, x, y);
      });
      return [out(ctx.baseName(ctx.state.files[0].name) + "_watermarked.pdf", await saveDoc(doc))];
    }
  };

  TOOLS["edit-metadata"] = {
    options: function (ctx) {
      var O = ctx.Opt;
      ctx.opt = { title: O.text("Title", ""), author: O.text("Author", ""), subject: O.text("Subject", ""), keywords: O.text("Keywords", "", { hint: "Separate keywords with commas." }), creator: O.text("Creator (app)", "") };
      for (var k in ctx.opt) ctx.optsBox.append(ctx.opt[k]);
      ctx.optsBox.append(O.note("Leave a field empty to remove it."));
    },
    onFiles: async function (ctx) {
      var d = await ctx.loadPdf(ctx.state.files[0]);
      ctx.opt.title.set(d.getTitle() || ""); ctx.opt.author.set(d.getAuthor() || ""); ctx.opt.subject.set(d.getSubject() || "");
      ctx.opt.keywords.set(d.getKeywords() || ""); ctx.opt.creator.set(d.getCreator() || "");
    },
    pages: { mode: "view" },
    renderMain: function (ctx) { viewPages(ctx); },
    run: async function (ctx) {
      var d = await ctx.loadPdf(ctx.state.files[0]), o = ctx.opt;
      d.setTitle(o.title.get()); d.setAuthor(o.author.get()); d.setSubject(o.subject.get());
      d.setKeywords(o.keywords.get().split(",").map(function (s) { return s.trim(); }).filter(Boolean));
      d.setCreator(o.creator.get()); d.setModificationDate(new Date());
      return [out(ctx.state.files[0].name, await saveDoc(d))];
    }
  };

  /* ---------- Sign PDF ---------- */
  function trimCanvas(c) {
    var g = c.getContext("2d"), d = g.getImageData(0, 0, c.width, c.height).data, x0 = c.width, y0 = c.height, x1 = -1, y1 = -1;
    for (var y = 0; y < c.height; y++) for (var x = 0; x < c.width; x++) if (d[(y * c.width + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (x1 < 0) return null;
    var pad = 4, o = document.createElement("canvas");
    o.width = x1 - x0 + 1 + pad * 2; o.height = y1 - y0 + 1 + pad * 2;
    o.getContext("2d").drawImage(c, x0 - pad, y0 - pad, o.width, o.height, 0, 0, o.width, o.height);
    return o;
  }
  TOOLS.sign = {
    optionsTitle: "Your signature",
    options: function (ctx) {
      var h = ctx.h, O = ctx.Opt, S = ctx.sig = { mode: "draw", page: 0, fx: 0.62, fy: 0.82, wf: 0.28 };
      var tabs = O.radio("Create it by", "sigmode", [["draw", "Drawing"], ["type", "Typing"]], "draw");
      var pad = h("canvas", { class: "sig-pad", width: 600, height: 220, "aria-label": "Draw your signature here" });
      var g = pad.getContext("2d"), drawing = false, last = null;
      var color = O.select("Ink color", [["#111827", "Black"], ["#1d3fb8", "Blue"]], "#111827");
      function pt(e) { var r = pad.getBoundingClientRect(); return [(e.clientX - r.left) * pad.width / r.width, (e.clientY - r.top) * pad.height / r.height]; }
      pad.addEventListener("pointerdown", function (e) { drawing = true; last = pt(e); pad.setPointerCapture(e.pointerId); });
      pad.addEventListener("pointermove", function (e) {
        if (!drawing) return; var p = pt(e);
        g.strokeStyle = color.get(); g.lineWidth = 4; g.lineCap = "round"; g.lineJoin = "round";
        g.beginPath(); g.moveTo(last[0], last[1]); g.lineTo(p[0], p[1]); g.stroke(); last = p;
      });
      ["pointerup", "pointercancel"].forEach(function (ev) { pad.addEventListener(ev, function () { if (drawing) { drawing = false; update(); } }); });
      var clear = h("button", { type: "button", class: "btn btn-ghost btn-small", text: "Clear", onclick: function () { g.clearRect(0, 0, pad.width, pad.height); update(); } });
      var padBox = h("div", { class: "opt" }, [h("p", { class: "lbl", text: "Draw with your mouse or finger" }), pad, clear]);
      var typed = O.text("Type your name", "", { maxlength: 40, autocomplete: "name" });
      var font = O.select("Style", [["Caveat", "Handwritten"], ["Dancing Script", "Script"], ["Kalam", "Casual"]], "Caveat");
      typed.input.addEventListener("input", update); font.input.addEventListener("change", update); color.input.addEventListener("change", update);
      var size = O.range("Signature size", 28, 10, 60, 1, function (v) { return v + "% of page width"; });
      size.input.addEventListener("input", function () { S.wf = size.get() / 100; placeOverlay(ctx); });
      var where = O.radio("Sign", "where", [["one", "This page only"], ["all", "Every page"]], "one");
      ctx.sigWhere = where;
      ctx.optsBox.append(tabs, padBox, typed, font, color, size, where, O.note("Drag the signature on the page to place it."));
      function show() { S.mode = tabs.get(); padBox.hidden = S.mode !== "draw"; typed.hidden = font.hidden = S.mode !== "type"; update(); }
      tabs.onChange(show);
      function update() {
        var c;
        if (S.mode === "draw") c = trimCanvas(pad);
        else {
          var t = typed.get().trim();
          if (t) {
            var tc = document.createElement("canvas"), tg = tc.getContext("2d"), f = "96px '" + font.get() + "', cursive";
            tg.font = f; tc.width = Math.ceil(tg.measureText(t).width) + 40; tc.height = 150;
            tg.font = f; tg.fillStyle = color.get(); tg.textBaseline = "middle"; tg.fillText(t, 20, 78);
            c = trimCanvas(tc);
          }
        }
        S.canvas = c; S.url = c ? c.toDataURL("image/png") : null;
        placeOverlay(ctx);
      }
      if (document.fonts) ["Caveat", "Dancing Script", "Kalam"].forEach(function (n) { document.fonts.load("48px '" + n + "'").then(function () { if (S.mode === "type") update(); }); });
      show();
    },
    pages: { mode: "place" },
    renderMain: async function (ctx) {
      var h = ctx.h, S = ctx.sig, n = ctx.state.pages.length;
      var nav = h("div", { class: "grid-bar" }, [
        h("button", { type: "button", class: "btn btn-ghost btn-small", disabled: S.page === 0, onclick: function () { S.page--; ctx.refresh(); }, text: "← Previous page" }),
        h("span", { class: "grid-count", text: "Page " + (S.page + 1) + " of " + n }),
        h("button", { type: "button", class: "btn btn-ghost btn-small", disabled: S.page >= n - 1, onclick: function () { S.page++; ctx.refresh(); }, text: "Next page →" })]);
      var stage = h("div", { class: "sign-stage" }), canvas = h("canvas", {}), ov = h("div", { class: "sig-overlay", tabindex: "0", "aria-label": "Signature. Drag to move, or use arrow keys." });
      stage.append(canvas, ov); ctx.main.append(nav, stage);
      S.stage = stage; S.ov = ov;
      var page = await ctx.state.pdf.getPage(S.page + 1), v1 = page.getViewport({ scale: 1 });
      var cssW = Math.min((ctx.main.clientWidth || 640) - 4, 760), scale = cssW / v1.width, dpr = window.devicePixelRatio || 1;
      var vp = page.getViewport({ scale: scale * dpr });
      canvas.width = vp.width; canvas.height = vp.height; canvas.style.width = cssW + "px"; canvas.style.height = (v1.height * scale) + "px";
      await page.render({ canvasContext: canvas.getContext("2d"), viewport: vp }).promise;
      S.viewport = page.getViewport({ scale: scale });
      placeOverlay(ctx);
      var start = null;
      ov.addEventListener("pointerdown", function (e) { start = [e.clientX, e.clientY, S.fx, S.fy]; ov.setPointerCapture(e.pointerId); e.preventDefault(); });
      ov.addEventListener("pointermove", function (e) {
        if (!start) return; var r = canvas.getBoundingClientRect();
        S.fx = Math.min(1, Math.max(0, start[2] + (e.clientX - start[0]) / r.width));
        S.fy = Math.min(1, Math.max(0, start[3] + (e.clientY - start[1]) / r.height)); placeOverlay(ctx);
      });
      ov.addEventListener("pointerup", function () { start = null; });
      ov.addEventListener("keydown", function (e) {
        var d = e.shiftKey ? 0.05 : 0.01, m = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, -d], ArrowDown: [0, d] }[e.key];
        if (m) { e.preventDefault(); S.fx = Math.min(1, Math.max(0, S.fx + m[0])); S.fy = Math.min(1, Math.max(0, S.fy + m[1])); placeOverlay(ctx); }
      });
    },
    run: async function (ctx) {
      var S = ctx.sig;
      if (!S.canvas) throw new Error(S.mode === "draw" ? "Draw your signature first." : "Type your name first.");
      var doc = await ctx.loadPdf(ctx.state.files[0]);
      var img = await doc.embedPng(new Uint8Array(await (await canvasBlob(S.canvas, "image/png")).arrayBuffer()));
      var pages = doc.getPages(), list = ctx.sigWhere.get() === "all" ? pages.map(function (_, i) { return i; }) : [S.page];
      var ratio = S.canvas.height / S.canvas.width;
      list.forEach(function (i) {
        var p = pages[i], b = box(p), rot = p.getRotation().angle % 360;
        var vw = rot % 180 ? b.height : b.width, vh = rot % 180 ? b.width : b.height;
        var w = vw * S.wf, hh = w * ratio;
        // top-left of the signature in viewer space -> PDF space (handles rotated pages)
        var vx = S.fx * vw, vy = S.fy * vh, x, y, ang = 0;
        if (rot === 0) { x = b.x + vx; y = b.y + vh - vy - hh; }
        else if (rot === 90) { x = b.x + vy + hh; y = b.y + vx; ang = 90; }
        else if (rot === 180) { x = b.x + vw - vx; y = b.y + vy + hh; ang = 180; }
        else { x = b.x + vh - vy - hh; y = b.y + vw - vx; ang = 270; }
        p.drawImage(img, { x: x, y: y, width: w, height: hh, rotate: L.degrees(ang) });
      });
      return [out(ctx.baseName(ctx.state.files[0].name) + "_signed.pdf", await saveDoc(doc))];
    }
  };
  function placeOverlay(ctx) {
    var S = ctx.sig; if (!S || !S.ov || !S.viewport) return;
    var cw = S.viewport.width, ch = S.viewport.height;
    if (!S.url) { S.ov.hidden = true; return; }
    S.ov.hidden = false;
    S.ov.innerHTML = "";
    var img = new Image(); img.src = S.url; img.alt = ""; S.ov.appendChild(img);
    var w = cw * S.wf, hh = w * (S.canvas.height / S.canvas.width);
    S.fx = Math.min(S.fx, Math.max(0, 1 - w / cw)); S.fy = Math.min(S.fy, Math.max(0, 1 - hh / ch));
    S.ov.style.width = w + "px"; S.ov.style.height = hh + "px"; S.ov.style.left = (S.fx * cw) + "px"; S.ov.style.top = (S.fy * ch) + "px";
  }

  /* =================== SECURITY =================== */
  TOOLS.unlock = {
    options: function (ctx) {
      ctx.opt = { info: ctx.h("p", { class: "note" }), pw: ctx.Opt.text("Password", "", { type: "password", autocomplete: "off", hint: "Only needed if the PDF asks for a password when you open it." }) };
      ctx.optsBox.append(ctx.opt.info, ctx.opt.pw, ctx.Opt.note("Only unlock PDFs you own or have permission to change.", "muted"));
    },
    onFiles: async function (ctx) {
      var info = await PDFCrypto.inspect(await ctx.readBytes(ctx.state.files[0]));
      ctx.lock = info;
      ctx.opt.pw.hidden = !info.needsPassword;
      ctx.opt.info.className = "note" + (info.encrypted ? " note-warn" : "");
      ctx.opt.info.textContent = !info.encrypted ? "This PDF isn't locked. It has no password or restrictions."
        : info.needsPassword ? "This PDF needs a password to open. Enter it to remove the protection."
        : "This PDF opens without a password but has restrictions (like no printing, copying or editing). Unlocking removes them.";
    },
    run: async function (ctx) {
      var f = ctx.state.files[0];
      if (ctx.lock && !ctx.lock.encrypted) throw new Error("This PDF isn't locked, so there's nothing to remove.");
      try {
        var b = await PDFCrypto.decrypt(await ctx.readBytes(f), ctx.opt.pw.get());
        return [out(ctx.baseName(f.name) + "_unlocked.pdf", b)];
      } catch (e) {
        if (e.message === "BAD_PASSWORD") throw new Error(ctx.opt.pw.get() ? "That password is wrong. Check capital letters and try again." : "Enter the PDF's password to unlock it.");
        throw new Error("This PDF uses a kind of protection we can't remove.");
      }
    }
  };
  TOOLS.protect = {
    options: function (ctx) {
      var O = ctx.Opt;
      ctx.opt = {
        pw: O.text("Password", "", { type: "password", autocomplete: "new-password" }),
        pw2: O.text("Repeat password", "", { type: "password", autocomplete: "new-password" }),
        print: O.check("Allow printing", true), copy: O.check("Allow copying text", true), modify: O.check("Allow editing", false)
      };
      for (var k in ctx.opt) ctx.optsBox.append(ctx.opt[k]);
      ctx.optsBox.append(O.note("Keep your password safe. If you lose it, nobody can open the file, including us.", "warn"));
    },
    run: async function (ctx) {
      var pw = ctx.opt.pw.get();
      if (!pw) throw new Error("Type a password first.");
      if (pw !== ctx.opt.pw2.get()) throw new Error("The two passwords don't match.");
      if (/[^\x20-\xFF]/.test(pw)) throw new Error("Use letters from the English alphabet, numbers and symbols in the password.");
      var owner = Array.prototype.map.call(crypto.getRandomValues(new Uint8Array(24)), function (b) { return (b % 36).toString(36); }).join("");
      var f = ctx.state.files[0];
      var bytes = await PDFCrypto.encrypt(await ctx.pdfBytes(f), pw, owner, { print: ctx.opt.print.get(), copy: ctx.opt.copy.get(), modify: ctx.opt.modify.get(), annotate: ctx.opt.modify.get(), assemble: ctx.opt.modify.get(), fillForms: true });
      return [out(ctx.baseName(f.name) + "_protected.pdf", bytes)];
    }
  };

  /* =================== IMAGES =================== */
  var EXT = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
  function hasAlpha(c) {
    var d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
    for (var i = 3; i < d.length; i += 16) if (d[i] < 250) return true;
    return false;
  }
  function flatten(c) {
    var o = document.createElement("canvas"); o.width = c.width; o.height = c.height;
    var g = o.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, o.width, o.height); g.drawImage(c, 0, 0); return o;
  }
  async function encode(c, type, q) {
    if (type === "image/jpeg") c = flatten(c);
    var b = await canvasBlob(c, type, q);
    if (!b || (type === "image/webp" && b.type !== "image/webp")) throw new Error("Your browser can't save " + (EXT[type] || type).toUpperCase() + " images. Try another format.");
    return b;
  }
  function imgName(f, type, suffix) { return ToolCore.baseName(f.name) + (suffix || "") + "." + EXT[type]; }
  function imageSummary(o, inS, outS) { return ToolCore.fmtSize(inS) + " → " + ToolCore.fmtSize(outS); }

  TOOLS["compress-image"] = {
    options: function (ctx) {
      var O = ctx.Opt;
      ctx.opt = {
        q: O.range("Quality", 72, 20, 95, 1, function (v) { return v + "%"; }),
        max: O.select("Maximum size", [["0", "Keep original size"], ["3840", "3840 px (4K)"], ["2560", "2560 px"], ["1920", "1920 px (Full HD)"], ["1280", "1280 px"], ["800", "800 px"]], "1920"),
        fmt: O.select("Save as", [["auto", "Best choice (automatic)"], ["image/jpeg", "JPG"], ["image/webp", "WebP (smallest)"], ["image/png", "PNG"]], "auto")
      };
      for (var k in ctx.opt) ctx.optsBox.append(ctx.opt[k]);
      ctx.optsBox.append(O.note("Automatic keeps transparent images transparent and saves photos as JPG."));
    },
    run: async function (ctx) {
      var res = [], max = +ctx.opt.max.get() || 0, q = ctx.opt.q.get() / 100, fmt = ctx.opt.fmt.get();
      for (var i = 0; i < ctx.state.files.length; i++) {
        var f = ctx.state.files[i];
        ctx.progress("Compressing " + f.name + " (" + (i + 1) + " of " + ctx.state.files.length + ")…");
        var c = await imageToCanvas(f, max, max), type = fmt;
        if (type === "auto") type = hasAlpha(c) ? "image/webp" : "image/jpeg";
        var b = await encode(c, type, q);
        if (b.size >= f.size && f.type === type && !max) b = f;
        res.push({ name: imgName(f, type, "_compressed"), blob: b, before: f.size });
      }
      return res;
    },
    doneTitle: function (o) {
      var b = o.reduce(function (s, r) { return s + r.before; }, 0), a = o.reduce(function (s, r) { return s + r.blob.size; }, 0), p = pct(a, b);
      return p > 0 ? (o.length > 1 ? "Your images are " : "Your image is ") + p + "% smaller" : "These images are already well compressed";
    },
    summary: imageSummary
  };

  TOOLS["resize-image"] = {
    options: function (ctx) {
      var O = ctx.Opt;
      ctx.opt = {
        mode: O.radio("Resize by", "rmode", [["pct", "Percentage"], ["px", "Exact size"]], "pct"),
        pct: O.range("Scale", 50, 5, 200, 5, function (v) { return v + "%"; }),
        w: O.number("Width (px)", 1200, 1, 20000), hgt: O.number("Height (px)", "", 1, 20000),
        keep: O.check("Keep proportions", true),
        fmt: O.select("Save as", [["same", "Same as original"], ["image/jpeg", "JPG"], ["image/png", "PNG"], ["image/webp", "WebP"]], "same")
      };
      ctx.opt.hgt.input.placeholder = "auto";
      for (var k in ctx.opt) ctx.optsBox.append(ctx.opt[k]);
      function show() { var px = ctx.opt.mode.get() === "px"; ctx.opt.pct.hidden = px; ctx.opt.w.hidden = ctx.opt.hgt.hidden = ctx.opt.keep.hidden = !px; }
      ctx.opt.mode.onChange(show); show();
    },
    run: async function (ctx) {
      var res = [], o = ctx.opt;
      for (var i = 0; i < ctx.state.files.length; i++) {
        var f = ctx.state.files[i], src = await imageToCanvas(f), w, hh;
        if (o.mode.get() === "pct") { w = src.width * o.pct.get() / 100; hh = src.height * o.pct.get() / 100; }
        else {
          w = o.w.get() || 0; hh = o.hgt.get() || 0;
          if (!w && !hh) throw new Error("Enter a width or a height.");
          if (o.keep.get()) { if (w && !hh) hh = src.height * w / src.width; else if (hh && !w) w = src.width * hh / src.height; else { var s = Math.min(w / src.width, hh / src.height); w = src.width * s; hh = src.height * s; } }
          else { w = w || src.width; hh = hh || src.height; }
        }
        w = Math.max(1, Math.round(w)); hh = Math.max(1, Math.round(hh));
        if (w * hh > 268e6) throw new Error("That size is too large for your browser.");
        var c = document.createElement("canvas"); c.width = w; c.height = hh;
        var g = c.getContext("2d"); g.imageSmoothingQuality = "high"; g.drawImage(src, 0, 0, w, hh);
        var type = o.fmt.get() === "same" ? (EXT[f.type] ? f.type : "image/png") : o.fmt.get();
        res.push({ name: imgName(f, type, "_" + w + "x" + hh), blob: await encode(c, type, 0.92) });
        ctx.progress("Resized " + (i + 1) + " of " + ctx.state.files.length + "…");
      }
      return res;
    },
    summary: imageSummary
  };

  TOOLS["convert-image"] = {
    options: function (ctx) {
      var O = ctx.Opt;
      ctx.opt = {
        fmt: O.radio("Convert to", "cfmt", [["image/jpeg", "JPG"], ["image/png", "PNG"], ["image/webp", "WebP"]], "image/jpeg"),
        q: O.range("Quality", 90, 40, 100, 1, function (v) { return v + "%"; })
      };
      ctx.optsBox.append(ctx.opt.fmt, ctx.opt.q, O.note("Transparent areas turn white when converting to JPG."));
      function show() { ctx.opt.q.hidden = ctx.opt.fmt.get() === "image/png"; }
      ctx.opt.fmt.onChange(show); show();
    },
    run: async function (ctx) {
      var res = [], type = ctx.opt.fmt.get(), q = ctx.opt.q.get() / 100;
      for (var i = 0; i < ctx.state.files.length; i++) {
        var f = ctx.state.files[i];
        res.push({ name: imgName(f, type), blob: await encode(await imageToCanvas(f), type, q) });
        ctx.progress("Converted " + (i + 1) + " of " + ctx.state.files.length + "…");
      }
      return res;
    },
    summary: imageSummary
  };

  window.TOOLS = TOOLS;
})();
