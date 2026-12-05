/* Tool framework: file picking, page thumbnails, options, running, downloads.
   Everything happens in the browser; nothing is uploaded. */
(function () {
  "use strict";
  var CFG = window.TOOL_CONFIG || {};
  var BASE = document.body.getAttribute("data-base") || "";
  if (window.pdfjsLib) pdfjsLib.GlobalWorkerOptions.workerSrc = BASE + "assets/vendor/pdf.worker.js";

  /* ---------- tiny DOM helper ---------- */
  function h(tag, attrs, kids) {
    var el = document.createElement(tag);
    if (attrs) for (var k in attrs) {
      var v = attrs[k];
      if (v == null || v === false) continue;
      if (k === "class") el.className = v;
      else if (k === "text") el.textContent = v;
      else if (k === "html") el.innerHTML = v;
      else if (k.slice(0, 2) === "on") el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? "" : v);
    }
    (kids || []).forEach(function (c) { if (c != null) el.appendChild(typeof c === "string" ? document.createTextNode(c) : c); });
    return el;
  }
  function fmtSize(n) {
    if (n < 1024) return n + " B";
    if (n < 1048576) return (n / 1024).toFixed(n < 10240 ? 1 : 0) + " KB";
    return (n / 1048576).toFixed(n < 10485760 ? 2 : 1) + " MB";
  }
  function baseName(name) { return name.replace(/\.[^.]+$/, ""); }
  function readBytes(file) { return file.arrayBuffer().then(function (b) { return new Uint8Array(b); }); }
  function tick() { return new Promise(function (r) { setTimeout(r, 0); }); }

  /* ---------- page ranges like "1-3, 5, 8-" ---------- */
  function parseRanges(text, total) {
    var out = [], parts = String(text || "").split(/[,;\s]+/).filter(Boolean);
    for (var i = 0; i < parts.length; i++) {
      var m = parts[i].match(/^(\d*)\s*-\s*(\d*)$/), a, b;
      if (m) { a = m[1] ? +m[1] : 1; b = m[2] ? +m[2] : total; }
      else if (/^\d+$/.test(parts[i])) { a = b = +parts[i]; }
      else throw new Error("“" + parts[i] + "” isn't a page number or range. Use something like 1-3, 5, 8-10.");
      if (a < 1 || b > total || a > b) throw new Error("Pages must be between 1 and " + total + ". Check “" + parts[i] + "”.");
      var r = []; for (var p = a; p <= b; p++) r.push(p - 1);
      out.push(r);
    }
    if (!out.length) throw new Error("Enter at least one page or range, like 1-3.");
    return out;
  }

  /* ---------- PDF loading (handles locked files) ---------- */
  var plainCache = new WeakMap();
  async function pdfBytes(file) {
    if (plainCache.has(file)) return plainCache.get(file);
    var bytes = await readBytes(file);
    var head = new TextDecoder("latin1").decode(bytes.subarray(0, 1024));
    if (head.indexOf("%PDF") < 0) throw new Error("“" + file.name + "” doesn't look like a PDF file.");
    var info;
    try { info = await PDFCrypto.inspect(bytes); } catch (e) { info = { encrypted: false }; }
    if (info.encrypted && CFG.id !== "unlock") {
      var pw = "";
      if (info.needsPassword) {
        pw = await askPassword(file.name);
        if (pw == null) throw new Error("“" + file.name + "” is password protected. Enter its password to continue.");
      }
      for (;;) {
        try { bytes = await PDFCrypto.decrypt(bytes, pw); break; }
        catch (e) {
          if (e.message !== "BAD_PASSWORD") throw new Error("This PDF uses a kind of protection we can't open.");
          pw = await askPassword(file.name, true);
          if (pw == null) throw new Error("“" + file.name + "” needs the correct password.");
        }
      }
    }
    plainCache.set(file, bytes);
    return bytes;
  }
  async function loadPdf(file) {
    var bytes = await pdfBytes(file);
    try { return await PDFLib.PDFDocument.load(bytes, { updateMetadata: false, ignoreEncryption: CFG.id === "unlock" }); }
    catch (e) { throw new Error("We couldn't read “" + file.name + "”. The file may be damaged."); }
  }
  async function pdfjsDoc(file) {
    var bytes = await pdfBytes(file);
    return pdfjsLib.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise;
  }

  /* ---------- password dialog ---------- */
  function askPassword(name, wrong) {
    return new Promise(function (resolve) {
      var input = h("input", { type: "password", id: "pwd-in", autocomplete: "off" });
      var dlg = h("div", { class: "modal-back" }, [h("form", { class: "modal", role: "dialog", "aria-modal": "true", "aria-labelledby": "pwd-h" }, [
        h("h2", { id: "pwd-h", text: wrong ? "That password didn't work" : "This PDF is locked" }),
        h("p", { text: "Enter the password for “" + name + "”. It stays on your device." }),
        h("label", { for: "pwd-in", class: "lbl", text: "Password" }), input,
        h("div", { class: "modal-actions" }, [
          h("button", { type: "button", class: "btn btn-ghost", onclick: function () { done(null); }, text: "Cancel" }),
          h("button", { type: "submit", class: "btn", text: "Open PDF" })])
      ])]);
      function done(v) { dlg.remove(); resolve(v); }
      dlg.querySelector("form").addEventListener("submit", function (e) { e.preventDefault(); done(input.value); });
      document.body.appendChild(dlg); input.focus();
    });
  }

  /* ---------- downloads ---------- */
  function download(blob, name) {
    var a = h("a", { href: URL.createObjectURL(blob), download: name });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 60000);
  }
  async function zipBlob(results) {
    var zip = new JSZip(), used = {};
    results.forEach(function (r) {
      var n = r.name, i = 2;
      while (used[n]) n = baseName(r.name) + " (" + (i++) + ")" + r.name.slice(baseName(r.name).length);
      used[n] = 1; zip.file(n, r.blob);
    });
    return zip.generateAsync({ type: "blob" });
  }
  function pdfBlob(bytes) { return new Blob([bytes], { type: "application/pdf" }); }

  /* ---------- option controls ---------- */
  var optSeq = 0;
  var Opt = {
    radio: function (label, name, choices, value) {
      var box = h("fieldset", { class: "opt" }, [h("legend", { class: "lbl", text: label })]);
      var wrap = h("div", { class: "seg" });
      choices.forEach(function (c) {
        var id = "o" + (++optSeq);
        wrap.appendChild(h("label", { class: "seg-item", for: id }, [
          h("input", { type: "radio", name: name, id: id, value: c[0], checked: c[0] === value }),
          h("span", {}, [h("strong", { text: c[1] }), c[2] ? h("small", { text: c[2] }) : null])]));
      });
      box.appendChild(wrap);
      box.get = function () { var c = box.querySelector("input:checked"); return c ? c.value : null; };
      box.onChange = function (fn) { wrap.addEventListener("change", fn); };
      return box;
    },
    text: function (label, value, attrs) {
      var id = "o" + (++optSeq);
      var input = h("input", Object.assign({ type: "text", id: id, value: value == null ? "" : value }, attrs || {}));
      var box = h("div", { class: "opt" }, [h("label", { class: "lbl", for: id, text: label }), input]);
      if (attrs && attrs.hint) box.appendChild(h("p", { class: "hint", text: attrs.hint }));
      box.get = function () { return input.value; };
      box.set = function (v) { input.value = v; };
      box.input = input;
      return box;
    },
    number: function (label, value, min, max, step) {
      var b = Opt.text(label, value, { type: "number", min: min, max: max, step: step || 1, inputmode: "numeric" });
      var g = b.get; b.get = function () { return Number(g()); };
      return b;
    },
    range: function (label, value, min, max, step, fmt) {
      var id = "o" + (++optSeq);
      var out = h("output", { for: id });
      var input = h("input", { type: "range", id: id, min: min, max: max, step: step || 1, value: value });
      function show() { out.textContent = fmt ? fmt(+input.value) : input.value; }
      input.addEventListener("input", show); show();
      var box = h("div", { class: "opt" }, [h("div", { class: "lbl-row" }, [h("label", { class: "lbl", for: id, text: label }), out]), input]);
      box.get = function () { return +input.value; };
      box.input = input;
      return box;
    },
    check: function (label, checked) {
      var id = "o" + (++optSeq);
      var input = h("input", { type: "checkbox", id: id, checked: !!checked });
      var box = h("div", { class: "opt opt-check" }, [input, h("label", { for: id, text: label })]);
      box.get = function () { return input.checked; };
      box.input = input;
      return box;
    },
    select: function (label, choices, value) {
      var id = "o" + (++optSeq);
      var sel = h("select", { id: id }, choices.map(function (c) { return h("option", { value: c[0], selected: c[0] === value, text: c[1] }); }));
      var box = h("div", { class: "opt" }, [h("label", { class: "lbl", for: id, text: label }), sel]);
      box.get = function () { return sel.value; };
      box.input = sel;
      return box;
    },
    color: function (label, value) {
      var id = "o" + (++optSeq);
      var input = h("input", { type: "color", id: id, value: value });
      var box = h("div", { class: "opt opt-inline" }, [h("label", { class: "lbl", for: id, text: label }), input]);
      box.get = function () { return input.value; };
      return box;
    },
    note: function (text, kind) { return h("p", { class: "note" + (kind ? " note-" + kind : ""), text: text }); }
  };

  /* ---------- thumbnails ---------- */
  var thumbQueue = Promise.resolve();
  function renderThumb(pdf, pageNo, canvas, width) {
    thumbQueue = thumbQueue.then(async function () {
      try {
        var page = await pdf.getPage(pageNo);
        var vp1 = page.getViewport({ scale: 1 });
        var scale = (width * (window.devicePixelRatio || 1)) / vp1.width;
        var vp = page.getViewport({ scale: scale });
        canvas.width = Math.round(vp.width); canvas.height = Math.round(vp.height);
        await page.render({ canvasContext: canvas.getContext("2d"), viewport: vp }).promise;
        canvas.classList.add("ready");
      } catch (e) { /* leave placeholder */ }
    });
    return thumbQueue;
  }
  var io = "IntersectionObserver" in window ? new IntersectionObserver(function (entries) {
    entries.forEach(function (en) {
      if (en.isIntersecting && en.target.__render) { var f = en.target.__render; en.target.__render = null; io.unobserve(en.target); f(); }
    });
  }, { rootMargin: "300px" }) : null;
  function lazy(el, fn) { if (io) { el.__render = fn; io.observe(el); } else fn(); }

  async function imageThumb(file, img) {
    img.src = URL.createObjectURL(file);
    img.onload = function () { setTimeout(function () { URL.revokeObjectURL(img.src); }, 2000); };
  }

  /* ---------- the app ---------- */
  function App(root) {
    var T = window.TOOLS[CFG.id];
    if (!T) { root.textContent = "Tool not found."; return; }
    var state = { files: [], pages: null, pdf: null, opts: {}, busy: false };
    var accept = CFG.accept === "image" ? "image/jpeg,image/png,image/webp,image/gif,image/bmp" : "application/pdf,.pdf";
    var input = h("input", { type: "file", accept: accept, multiple: !!CFG.multiple, class: "sr", id: "file-in", tabindex: "-1" });
    var noun = CFG.accept === "image" ? (CFG.multiple ? "images" : "an image") : (CFG.multiple ? "PDF files" : "a PDF file");

    var drop = h("div", { class: "drop", id: "drop" }, [
      h("div", { class: "drop-inner" }, [
        h("button", { type: "button", class: "btn btn-big", onclick: function () { input.click(); }, text: CFG.multiple ? "Select " + noun : "Select " + noun.replace(/^an? /, "") }),
        h("p", { class: "drop-hint", text: "or drop " + noun + " here" }),
        h("p", { class: "drop-private" }, [h("span", { class: "lock-ico", "aria-hidden": "true" }), "Files stay on your device. Nothing is uploaded."])
      ]), input]);
    var main = h("div", { class: "work-main" });
    var optsBox = h("div", { class: "opts" });
    var runBtn = h("button", { type: "button", class: "btn btn-run", id: "run", text: CFG.button || "Start" });
    var status = h("p", { class: "status", role: "status", "aria-live": "polite" });
    var addMore = CFG.multiple ? h("button", { type: "button", class: "btn btn-ghost btn-small", onclick: function () { input.click(); }, text: "Add more files" }) : null;
    var side = h("aside", { class: "work-side" }, [h("h2", { text: T.optionsTitle || "Options" }), optsBox, runBtn, status,
      h("button", { type: "button", class: "linkish", onclick: reset, text: "Start over with other files" })]);
    var work = h("div", { class: "work", hidden: true }, [h("div", { class: "work-col" }, [h("div", { class: "work-bar" }, [h("p", { class: "work-title" }), addMore]), main]), side]);
    var result = h("div", { class: "result", hidden: true, tabindex: "-1" });
    root.append(drop, work, result);

    var ctx = {
      h: h, Opt: Opt, state: state, main: main, optsBox: optsBox, status: status, fmtSize: fmtSize, baseName: baseName,
      parseRanges: parseRanges, loadPdf: loadPdf, pdfBytes: pdfBytes, pdfjsDoc: pdfjsDoc, readBytes: readBytes,
      pdfBlob: pdfBlob, tick: tick, renderThumb: renderThumb, lazy: lazy,
      progress: function (msg) { status.textContent = msg; status.className = "status"; },
      refresh: function () { renderMain(); }
    };

    /* drag & drop + paste */
    ["dragenter", "dragover"].forEach(function (ev) {
      document.addEventListener(ev, function (e) { if (hasFiles(e)) { e.preventDefault(); root.classList.add("dragging"); } });
    });
    ["dragleave", "drop"].forEach(function (ev) {
      document.addEventListener(ev, function (e) { if (ev === "drop" || !e.relatedTarget) root.classList.remove("dragging"); });
    });
    document.addEventListener("drop", function (e) {
      if (!hasFiles(e)) return;
      e.preventDefault();
      addFiles(Array.prototype.slice.call(e.dataTransfer.files));
    });
    document.addEventListener("paste", function (e) {
      var fs = Array.prototype.slice.call((e.clipboardData && e.clipboardData.files) || []);
      if (fs.length) addFiles(fs);
    });
    function hasFiles(e) { return e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types, "Files") >= 0; }
    input.addEventListener("change", function () { addFiles(Array.prototype.slice.call(input.files)); input.value = ""; });

    function okType(f) {
      if (CFG.accept === "image") return /^image\/(jpeg|png|webp|gif|bmp)$/.test(f.type);
      return f.type === "application/pdf" || /\.pdf$/i.test(f.name);
    }
    async function addFiles(list) {
      if (state.busy) return;
      var good = list.filter(okType), bad = list.length - good.length;
      if (!good.length) { flash(bad ? "Please choose " + noun + ". " + (CFG.accept === "image" ? "JPG, PNG, WebP, GIF and BMP work." : "Only PDF files work here.") : ""); return; }
      if (!CFG.multiple) { state.files = [good[0]]; }
      else state.files = state.files.concat(good);
      drop.hidden = true; work.hidden = false; result.hidden = true;
      status.textContent = bad ? bad + " file(s) skipped because they weren't the right type." : "";
      if (T.pages) {
        try {
          ctx.progress("Reading pages…");
          state.pdf = await pdfjsDoc(state.files[0]);
          state.pages = [];
          for (var i = 0; i < state.pdf.numPages; i++) state.pages.push({ i: i, rot: 0, sel: !!T.pages.defaultSelected, del: false });
          status.textContent = "";
        } catch (e) { fail(e); reset(); return; }
      }
      if (!optsBox.__built) { optsBox.__built = true; if (T.options) T.options(ctx); }
      if (T.onFiles) try { await T.onFiles(ctx); } catch (e) { fail(e); }
      renderMain();
    }
    function flash(msg) { var p = drop.querySelector(".drop-hint"); p.textContent = msg; p.classList.add("warn"); }

    function renderMain() {
      var title = work.querySelector(".work-title");
      main.innerHTML = "";
      if (T.pages) {
        title.textContent = state.files[0].name + " (" + state.pages.length + " page" + (state.pages.length === 1 ? "" : "s") + ")";
        if (T.renderMain) T.renderMain(ctx); else pageGrid(T.pages.mode);
      } else if (T.renderMain) {
        title.textContent = state.files.length === 1 ? state.files[0].name : state.files.length + " files";
        T.renderMain(ctx);
      } else {
        title.textContent = state.files.length + (state.files.length === 1 ? " file" : " files") + (CFG.multiple && state.files.length > 1 ? ". Drag to change the order." : "");
        fileList();
      }
    }

    /* list of files with reorder */
    function fileList() {
      var ul = h("ul", { class: "files" });
      state.files.forEach(function (f, idx) {
        var thumb = CFG.accept === "image" ? h("img", { alt: "" }) : h("canvas", { width: 60, height: 80 });
        var li = h("li", { class: "file", draggable: CFG.multiple ? "true" : null }, [
          h("div", { class: "file-thumb" }, [thumb]),
          h("div", { class: "file-info" }, [h("p", { class: "file-name", text: f.name }), h("p", { class: "file-size", text: fmtSize(f.size) })]),
          h("div", { class: "file-actions" }, [
            CFG.multiple ? h("button", { type: "button", class: "icon-btn", "aria-label": "Move " + f.name + " up", disabled: idx === 0, onclick: function () { move(idx, -1); }, text: "↑" }) : null,
            CFG.multiple ? h("button", { type: "button", class: "icon-btn", "aria-label": "Move " + f.name + " down", disabled: idx === state.files.length - 1, onclick: function () { move(idx, 1); }, text: "↓" }) : null,
            h("button", { type: "button", class: "icon-btn danger", "aria-label": "Remove " + f.name, onclick: function () { state.files.splice(idx, 1); if (!state.files.length) reset(); else renderMain(); }, text: "✕" })])
        ]);
        li.addEventListener("dragstart", function (e) { e.dataTransfer.setData("text/x-idx", String(idx)); li.classList.add("dragging-item"); });
        li.addEventListener("dragend", function () { li.classList.remove("dragging-item"); });
        li.addEventListener("dragover", function (e) { if (Array.prototype.indexOf.call(e.dataTransfer.types, "text/x-idx") >= 0) { e.preventDefault(); e.stopPropagation(); li.classList.add("drop-target"); } });
        li.addEventListener("dragleave", function () { li.classList.remove("drop-target"); });
        li.addEventListener("drop", function (e) {
          var from = e.dataTransfer.getData("text/x-idx"); if (from === "") return;
          e.preventDefault(); e.stopPropagation();
          var it = state.files.splice(+from, 1)[0]; state.files.splice(idx, 0, it); renderMain();
        });
        ul.appendChild(li);
        if (CFG.accept === "image") imageThumb(f, thumb);
        else lazy(thumb, function () { pdfjsDoc(f).then(function (d) { renderThumb(d, 1, thumb, 60); }).catch(function () {}); });
      });
      main.appendChild(ul);
    }
    function move(i, d) { var it = state.files.splice(i, 1)[0]; state.files.splice(i + d, 0, it); renderMain(); }

    /* page thumbnails grid. modes: select | organize | rotate */
    function pageGrid(mode) {
      var bar = h("div", { class: "grid-bar" });
      if (mode === "select") {
        bar.append(
          h("button", { type: "button", class: "btn btn-ghost btn-small", onclick: function () { state.pages.forEach(function (p) { p.sel = true; }); renderMain(); }, text: "Select all" }),
          h("button", { type: "button", class: "btn btn-ghost btn-small", onclick: function () { state.pages.forEach(function (p) { p.sel = false; }); renderMain(); }, text: "Clear" }),
          h("span", { class: "grid-count", text: state.pages.filter(function (p) { return p.sel; }).length + " selected" }));
      }
      if (mode === "rotate" || mode === "organize") {
        bar.append(
          h("button", { type: "button", class: "btn btn-ghost btn-small", onclick: function () { state.pages.forEach(function (p) { p.rot = (p.rot + 270) % 360; }); renderMain(); }, text: "↺ Rotate all left" }),
          h("button", { type: "button", class: "btn btn-ghost btn-small", onclick: function () { state.pages.forEach(function (p) { p.rot = (p.rot + 90) % 360; }); renderMain(); }, text: "↻ Rotate all right" }));
        if (mode === "organize") bar.append(h("button", { type: "button", class: "btn btn-ghost btn-small", onclick: function () { state.pages.sort(function (a, b) { return a.i - b.i; }); state.pages.forEach(function (p) { p.rot = 0; p.del = false; }); renderMain(); }, text: "Reset" }));
      }
      if (T.pages.hint) bar.append(h("p", { class: "grid-hint", text: T.pages.hint }));
      main.appendChild(bar);
      var grid = h("ol", { class: "pages pages-" + mode });
      state.pages.forEach(function (p, idx) {
        var canvas = h("canvas", { width: 120, height: 160 });
        var label = "Page " + (p.i + 1);
        var tile = h("li", { class: "page" + (p.sel ? " sel" : "") + (p.del ? " del" : ""), draggable: mode === "organize" ? "true" : null }, []);
        var face = h(mode === "organize" ? "div" : "button", mode === "organize" ? { class: "page-face" } : {
          type: "button", class: "page-face", "aria-pressed": mode === "select" ? String(p.sel) : null,
          "aria-label": mode === "select" ? label + (p.sel ? ", selected" : "") : label + ", rotate right",
          onclick: function () { if (mode === "select") p.sel = !p.sel; else p.rot = (p.rot + 90) % 360; renderMain(); }
        }, [h("div", { class: "page-canvas", style: "transform:rotate(" + p.rot + "deg)" + (p.rot % 180 ? " scale(0.74)" : "") }, [canvas]),
          mode === "select" ? h("span", { class: "page-tick", "aria-hidden": "true", text: T.pages.tick || "✓" }) : null]);
        tile.appendChild(face);
        tile.appendChild(h("p", { class: "page-num", text: String(p.i + 1) + (p.rot ? " (" + p.rot + "°)" : "") }));
        if (mode === "organize") {
          tile.appendChild(h("div", { class: "page-tools" }, [
            h("button", { type: "button", class: "icon-btn", "aria-label": "Move " + label + " earlier", disabled: idx === 0, onclick: function () { movePage(idx, -1); }, text: "←" }),
            h("button", { type: "button", class: "icon-btn", "aria-label": "Rotate " + label, onclick: function () { p.rot = (p.rot + 90) % 360; renderMain(); }, text: "↻" }),
            h("button", { type: "button", class: "icon-btn danger", "aria-label": (p.del ? "Restore " : "Delete ") + label, onclick: function () { p.del = !p.del; renderMain(); }, text: p.del ? "↩" : "✕" }),
            h("button", { type: "button", class: "icon-btn", "aria-label": "Move " + label + " later", disabled: idx === state.pages.length - 1, onclick: function () { movePage(idx, 1); }, text: "→" })]));
          tile.addEventListener("dragstart", function (e) { e.dataTransfer.setData("text/x-page", String(idx)); tile.classList.add("dragging-item"); });
          tile.addEventListener("dragend", function () { tile.classList.remove("dragging-item"); });
          tile.addEventListener("dragover", function (e) { if (Array.prototype.indexOf.call(e.dataTransfer.types, "text/x-page") >= 0) { e.preventDefault(); e.stopPropagation(); tile.classList.add("drop-target"); } });
          tile.addEventListener("dragleave", function () { tile.classList.remove("drop-target"); });
          tile.addEventListener("drop", function (e) {
            var from = e.dataTransfer.getData("text/x-page"); if (from === "") return;
            e.preventDefault(); e.stopPropagation();
            var it = state.pages.splice(+from, 1)[0]; state.pages.splice(idx, 0, it); renderMain();
          });
        }
        grid.appendChild(tile);
        lazy(canvas, function () { renderThumb(state.pdf, p.i + 1, canvas, 120); });
      });
      main.appendChild(grid);
    }
    function movePage(i, d) { var it = state.pages.splice(i, 1)[0]; state.pages.splice(i + d, 0, it); renderMain(); }

    /* running the tool */
    runBtn.addEventListener("click", run);
    async function run() {
      if (state.busy) return;
      if (CFG.minFiles && state.files.length < CFG.minFiles) { fail(new Error("Add at least " + CFG.minFiles + " files.")); return; }
      state.busy = true; runBtn.disabled = true; root.classList.add("busy");
      ctx.progress("Working… this happens on your device, so big files can take a moment.");
      var t0 = performance.now();
      try {
        await tick();
        var out = await T.run(ctx);
        if (!out || !out.length) throw new Error("Nothing was produced. Check your options and try again.");
        showResult(out, performance.now() - t0);
        status.textContent = "";
      } catch (e) { console.error(e); fail(e); }
      finally { state.busy = false; runBtn.disabled = false; root.classList.remove("busy"); }
    }
    function fail(e) { status.textContent = e && e.message ? e.message : String(e); status.className = "status error"; }

    function showResult(out, ms) {
      var inSize = state.files.reduce(function (s, f) { return s + f.size; }, 0);
      var outSize = out.reduce(function (s, r) { return s + (r.blob ? r.blob.size : 0); }, 0);
      result.innerHTML = "";
      var head = h("div", { class: "result-head" }, [
        h("span", { class: "result-ok", "aria-hidden": "true", text: "✓" }),
        h("div", {}, [h("h2", { text: T.doneTitle ? T.doneTitle(out) : "Your " + (out.length === 1 ? "file is" : out.length + " files are") + " ready" }),
          h("p", { class: "result-meta", text: (T.summary ? T.summary(out, inSize, outSize) : fmtSize(outSize)) + (ms < 1000 ? ". Done in under a second." : ". Done in " + (ms / 1000).toFixed(1) + " seconds.") })])]);
      result.appendChild(head);
      var acts = h("div", { class: "result-actions" });
      if (out.length === 1 && out[0].blob) {
        acts.appendChild(h("button", { type: "button", class: "btn btn-big", onclick: function () { download(out[0].blob, out[0].name); }, text: "Download " + (out[0].label || out[0].name.split(".").pop().toUpperCase()) }));
      } else if (out.length > 1) {
        acts.appendChild(h("button", { type: "button", class: "btn btn-big", onclick: async function () { this.disabled = true; download(await zipBlob(out), (CFG.zipName || baseName(state.files[0].name)) + ".zip"); this.disabled = false; }, text: "Download all (.zip)" }));
      }
      acts.appendChild(h("button", { type: "button", class: "btn btn-ghost", onclick: function () { result.hidden = true; work.hidden = false; }, text: "Back to options" }));
      acts.appendChild(h("button", { type: "button", class: "btn btn-ghost", onclick: reset, text: "Start over" }));
      result.appendChild(acts);
      if (out[0].preview) result.appendChild(out[0].preview);
      if (out.length > 1) {
        var ul = h("ul", { class: "result-list" });
        out.forEach(function (r) {
          ul.appendChild(h("li", {}, [h("span", { class: "rl-name", text: r.name }), h("span", { class: "rl-size", text: fmtSize(r.blob.size) }),
            h("button", { type: "button", class: "btn btn-ghost btn-small", onclick: function () { download(r.blob, r.name); }, text: "Download" })]));
        });
        result.appendChild(ul);
      }
      var related = document.getElementById("next-tools");
      if (related) result.appendChild(related.cloneNode(true)).hidden = false;
      work.hidden = true; result.hidden = false; result.focus();
      if (window.goatcounter && window.goatcounter.count) try { window.goatcounter.count({ path: "tool-used/" + CFG.id, title: "Used " + CFG.id, event: true }); } catch (e) {}
    }

    function reset() {
      state.files = []; state.pages = null; state.pdf = null;
      drop.hidden = false; work.hidden = true; result.hidden = true; status.textContent = "";
      var p = drop.querySelector(".drop-hint"); p.textContent = "or drop " + noun + " here"; p.classList.remove("warn");
      if (T.onReset) T.onReset(ctx);
    }
  }

  window.ToolCore = { h: h, Opt: Opt, fmtSize: fmtSize, baseName: baseName, parseRanges: parseRanges, download: download };
  document.addEventListener("DOMContentLoaded", function () {
    var root = document.getElementById("app");
    if (root && window.TOOLS) App(root);
  });
})();
