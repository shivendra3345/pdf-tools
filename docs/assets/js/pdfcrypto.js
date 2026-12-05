/* PDF Standard Security Handler for pdf-lib, running entirely in the browser.
   Decrypts RC4 40/128, AES-128 and AES-256 (R2-R6) files with a password,
   and encrypts with AES-128 (V4/R4), which every PDF reader supports. */
(function () {
  "use strict";
  var L = window.PDFLib;
  var PAD = new Uint8Array([0x28,0xBF,0x4E,0x5E,0x4E,0x75,0x8A,0x41,0x64,0x00,0x4E,0x56,0xFF,0xFA,0x01,0x08,
    0x2E,0x2E,0x00,0xB6,0xD0,0x68,0x3E,0x80,0x2F,0x0C,0xA9,0xFE,0x64,0x53,0x69,0x7A]);
  var subtle = window.crypto.subtle;

  /* ---------- small helpers ---------- */
  function concat() {
    var n = 0, i, a = arguments;
    for (i = 0; i < a.length; i++) n += a[i].length;
    var out = new Uint8Array(n), o = 0;
    for (i = 0; i < a.length; i++) { out.set(a[i], o); o += a[i].length; }
    return out;
  }
  function eq(a, b, n) { for (var i = 0; i < n; i++) if (a[i] !== b[i]) return false; return true; }
  function int32le(v) { return new Uint8Array([v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255]); }
  function latin1(str) {
    var out = new Uint8Array(Math.min(str.length, 32));
    for (var i = 0; i < out.length; i++) { var c = str.charCodeAt(i); out[i] = c < 256 ? c : 63; }
    return out;
  }
  function utf8(str) { return new TextEncoder().encode(str).slice(0, 127); }
  function padPw(pw) { var out = new Uint8Array(32); var n = Math.min(32, pw.length); out.set(pw.subarray(0, n)); out.set(PAD.subarray(0, 32 - n), n); return out; }
  function rand(n) { var b = new Uint8Array(n); crypto.getRandomValues(b); return b; }
  function toHex(b) { var s = ""; for (var i = 0; i < b.length; i++) s += (b[i] < 16 ? "0" : "") + b[i].toString(16); return s; }

  /* ---------- MD5 ---------- */
  function md5(bytes) {
    var K = [], s = [7,12,17,22,7,12,17,22,7,12,17,22,7,12,17,22,5,9,14,20,5,9,14,20,5,9,14,20,5,9,14,20,
      4,11,16,23,4,11,16,23,4,11,16,23,4,11,16,23,6,10,15,21,6,10,15,21,6,10,15,21,6,10,15,21];
    for (var i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) | 0;
    var len = bytes.length, nBlocks = ((len + 8) >> 6) + 1, words = new Int32Array(nBlocks * 16);
    for (i = 0; i < len; i++) words[i >> 2] |= bytes[i] << ((i % 4) * 8);
    words[len >> 2] |= 0x80 << ((len % 4) * 8);
    words[nBlocks * 16 - 2] = (len * 8) | 0;
    words[nBlocks * 16 - 1] = Math.floor(len / 536870912);
    var a0 = 0x67452301, b0 = 0xefcdab89 | 0, c0 = 0x98badcfe | 0, d0 = 0x10325476;
    for (var blk = 0; blk < words.length; blk += 16) {
      var A = a0, B = b0, C = c0, D = d0, F, g;
      for (i = 0; i < 64; i++) {
        if (i < 16) { F = (B & C) | (~B & D); g = i; }
        else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; }
        else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; }
        else { F = C ^ (B | ~D); g = (7 * i) % 16; }
        var tmp = D; D = C; C = B;
        var x = (A + F + K[i] + words[blk + g]) | 0;
        B = (B + ((x << s[i]) | (x >>> (32 - s[i])))) | 0;
        A = tmp;
      }
      a0 = (a0 + A) | 0; b0 = (b0 + B) | 0; c0 = (c0 + C) | 0; d0 = (d0 + D) | 0;
    }
    var out = new Uint8Array(16), st = [a0, b0, c0, d0];
    for (i = 0; i < 16; i++) out[i] = (st[i >> 2] >>> ((i % 4) * 8)) & 255;
    return out;
  }

  /* ---------- RC4 ---------- */
  function rc4(key, data) {
    var S = new Uint8Array(256), i, j = 0, t;
    for (i = 0; i < 256; i++) S[i] = i;
    for (i = 0; i < 256; i++) { j = (j + S[i] + key[i % key.length]) & 255; t = S[i]; S[i] = S[j]; S[j] = t; }
    var out = new Uint8Array(data.length); i = 0; j = 0;
    for (var k = 0; k < data.length; k++) {
      i = (i + 1) & 255; j = (j + S[i]) & 255; t = S[i]; S[i] = S[j]; S[j] = t;
      out[k] = data[k] ^ S[(S[i] + S[j]) & 255];
    }
    return out;
  }
  function xorKey(key, v) { var k = new Uint8Array(key.length); for (var i = 0; i < key.length; i++) k[i] = key[i] ^ v; return k; }

  /* ---------- AES via WebCrypto ---------- */
  var keyCache = new Map();
  async function aesKey(raw) {
    var h = toHex(raw);
    if (!keyCache.has(h)) {
      if (keyCache.size > 500) keyCache.clear();
      keyCache.set(h, subtle.importKey("raw", raw, { name: "AES-CBC" }, false, ["encrypt", "decrypt"]));
    }
    return keyCache.get(h);
  }
  async function aesEncrypt(raw, iv, data) { // PKCS#7 padded
    return new Uint8Array(await subtle.encrypt({ name: "AES-CBC", iv: iv }, await aesKey(raw), data));
  }
  async function aesEncryptNoPad(raw, iv, data) {
    return (await aesEncrypt(raw, iv, data)).subarray(0, data.length);
  }
  // CBC decrypt returning raw blocks (no padding check). WebCrypto insists on valid
  // padding, so we append a block that decrypts to a full padding block.
  async function aesDecryptRaw(raw, iv, data) {
    var n = data.length - (data.length % 16);
    if (n === 0) return new Uint8Array(0);
    data = data.subarray(0, n);
    var key = await aesKey(raw);
    var last = data.subarray(n - 16, n), pad = new Uint8Array(16).fill(16);
    var extra = (await aesEncrypt(raw, last, pad)).subarray(0, 16);
    return new Uint8Array(await subtle.decrypt({ name: "AES-CBC", iv: iv }, key, concat(data, extra)));
  }
  function stripPkcs7(b) {
    if (!b.length) return b;
    var p = b[b.length - 1];
    if (p < 1 || p > 16 || p > b.length) return b;
    for (var i = b.length - p; i < b.length; i++) if (b[i] !== p) return b;
    return b.subarray(0, b.length - p);
  }
  async function sha(n, data) { return new Uint8Array(await subtle.digest("SHA-" + n, data)); }

  /* ---------- R6 hash (ISO 32000-2, algorithm 2.B) ---------- */
  async function hash2B(pw, salt, udata, rev) {
    var K = await sha(256, concat(pw, salt, udata));
    if (rev === 5) return K;
    for (var i = 0; ; i++) {
      var seq = concat(pw, K, udata), K1 = new Uint8Array(seq.length * 64);
      for (var r = 0; r < 64; r++) K1.set(seq, r * seq.length);
      var E = await aesEncryptNoPad(K.subarray(0, 16), K.subarray(16, 32), K1);
      var m = 0; for (var q = 0; q < 16; q++) m += E[q];
      m %= 3;
      K = await sha(m === 0 ? 256 : m === 1 ? 384 : 512, E);
      if (i >= 63 && E[E.length - 1] <= i - 31) break;
    }
    return K.subarray(0, 32);
  }

  /* ---------- reading the security dictionary ---------- */
  function strBytes(o) { return o && o.asBytes ? o.asBytes() : new Uint8Array(0); }
  function num(o, d) { return o && o.asNumber ? o.asNumber() : d; }

  function readSecurity(ctx) {
    var t = ctx.trailerInfo;
    if (!t.Encrypt) return null;
    var enc = t.Encrypt instanceof L.PDFRef ? ctx.lookup(t.Encrypt) : t.Encrypt;
    var g = function (k) { return enc.lookup(L.PDFName.of(k)); };
    var filter = g("Filter");
    if (filter && filter.asString && filter.asString() !== "/Standard") throw new Error("UNSUPPORTED_HANDLER");
    var id0 = new Uint8Array(0);
    if (t.ID) { var idArr = t.ID instanceof L.PDFRef ? ctx.lookup(t.ID) : t.ID; id0 = strBytes(idArr.lookup ? idArr.lookup(0) : idArr.get(0)); }
    var V = num(g("V"), 0), R = num(g("R"), 2);
    var sec = { ref: t.Encrypt instanceof L.PDFRef ? t.Encrypt : null, V: V, R: R, O: strBytes(g("O")), U: strBytes(g("U")),
      OE: strBytes(g("OE")), UE: strBytes(g("UE")), P: num(g("P"), -1) | 0, id0: id0,
      length: num(g("Length"), 40), encryptMetadata: true, stm: "V2", str: "V2" };
    var em = g("EncryptMetadata"); if (em && em.asBoolean && !em.asBoolean()) sec.encryptMetadata = false;
    if (V >= 4) {
      var cf = g("CF"), cfm = function (name) {
        if (!name || name.asString() === "/Identity") return "None";
        var f = cf && cf.lookup(L.PDFName.of(name.asString().slice(1)));
        var m = f && f.lookup(L.PDFName.of("CFM"));
        var len = f && f.lookup(L.PDFName.of("Length"));
        if (len && V === 4) sec.length = num(len, 16) <= 32 ? num(len, 16) * 8 : num(len, 128);
        return m ? m.asString().slice(1) : "None";
      };
      sec.stm = cfm(g("StmF")); sec.str = cfm(g("StrF"));
      if (V === 4 && sec.length < 40) sec.length = 128;
    }
    if (V === 1) sec.length = 40;
    return sec;
  }

  /* ---------- password checking (returns the file key or null) ---------- */
  function key24(sec, padded) {
    var n = sec.R === 2 ? 5 : sec.length / 8;
    var h = md5(concat(padded, sec.O.subarray(0, 32), int32le(sec.P), sec.id0,
      sec.R >= 4 && !sec.encryptMetadata ? new Uint8Array([255, 255, 255, 255]) : new Uint8Array(0)));
    if (sec.R >= 3) for (var i = 0; i < 50; i++) h = md5(h.subarray(0, n));
    return h.subarray(0, n);
  }
  function checkUser24(sec, padded) {
    var key = key24(sec, padded);
    if (sec.R === 2) return eq(rc4(key, PAD), sec.U, 32) ? key : null;
    var x = rc4(key, md5(concat(PAD, sec.id0)));
    for (var i = 1; i <= 19; i++) x = rc4(xorKey(key, i), x);
    return eq(x, sec.U, 16) ? key : null;
  }
  function ownerToUser24(sec, ownerPw) {
    var n = sec.R === 2 ? 5 : sec.length / 8, k = md5(padPw(ownerPw));
    if (sec.R >= 3) for (var i = 0; i < 50; i++) k = md5(k.subarray(0, n));
    k = k.subarray(0, n);
    var u = sec.O.subarray(0, 32);
    if (sec.R === 2) return rc4(k, u);
    for (i = 19; i >= 0; i--) u = rc4(xorKey(k, i), u);
    return u;
  }
  async function getKey(sec, password) {
    if (sec.R <= 4) {
      var pw = latin1(password);
      var key = checkUser24(sec, padPw(pw));
      if (key) return { key: key, owner: false };
      key = checkUser24(sec, ownerToUser24(sec, pw));
      return key ? { key: key, owner: true } : null;
    }
    var p = utf8(password), U = sec.U.subarray(0, 48), O = sec.O.subarray(0, 48);
    if (eq(await hash2B(p, O.subarray(32, 40), U, sec.R), O, 32)) {
      var ik = await hash2B(p, O.subarray(40, 48), U, sec.R);
      return { key: await aesDecryptRaw(ik, new Uint8Array(16), sec.OE.subarray(0, 32)), owner: true };
    }
    if (eq(await hash2B(p, U.subarray(32, 40), new Uint8Array(0), sec.R), U, 32)) {
      var ik2 = await hash2B(p, U.subarray(40, 48), new Uint8Array(0), sec.R);
      return { key: await aesDecryptRaw(ik2, new Uint8Array(16), sec.UE.subarray(0, 32)), owner: false };
    }
    return null;
  }

  /* ---------- per-object decryption ---------- */
  function objKey(sec, key, ref, aes) {
    if (sec.R >= 5) return key;
    var n = ref.objectNumber, gnum = ref.generationNumber;
    var h = md5(concat(key, new Uint8Array([n & 255, (n >> 8) & 255, (n >> 16) & 255, gnum & 255, (gnum >> 8) & 255]),
      aes ? new Uint8Array([0x73, 0x41, 0x6c, 0x54]) : new Uint8Array(0)));
    return h.subarray(0, Math.min(key.length + 5, 16));
  }
  async function decryptBytes(sec, key, ref, data, method) {
    if (method === "None") return data;
    if (method === "V2" || sec.V < 4) return rc4(objKey(sec, key, ref, false), data);
    if (data.length < 32) return data.length === 16 ? new Uint8Array(0) : data;
    var k = objKey(sec, key, ref, true);
    return stripPkcs7(await aesDecryptRaw(k, data.subarray(0, 16), data.subarray(16)));
  }

  async function walkStrings(obj, fn) {
    if (obj instanceof L.PDFDict) {
      var entries = obj.entries();
      for (var i = 0; i < entries.length; i++) {
        var v = entries[i][1];
        if (v instanceof L.PDFString || v instanceof L.PDFHexString) obj.set(entries[i][0], await fn(v));
        else if (v instanceof L.PDFDict || v instanceof L.PDFArray) await walkStrings(v, fn);
      }
    } else if (obj instanceof L.PDFArray) {
      for (var j = 0; j < obj.size(); j++) {
        var w = obj.get(j);
        if (w instanceof L.PDFString || w instanceof L.PDFHexString) obj.set(j, await fn(w));
        else if (w instanceof L.PDFDict || w instanceof L.PDFArray) await walkStrings(w, fn);
      }
    }
  }
  function isType(stream, t) { var x = stream.dict.lookup(L.PDFName.of("Type")); return x && x.asString && x.asString() === "/" + t; }

  /* ---------- object-stream hook: decrypt ObjStm data before pdf-lib parses it ---------- */
  var hook = null;
  var origHeader = L.PDFParser.prototype.parseIndirectObjectHeader;
  L.PDFParser.prototype.parseIndirectObjectHeader = function () {
    var ref = origHeader.apply(this, arguments);
    this.__lastRef = ref;
    return ref;
  };
  var origRawParse = L.PDFParser.prototype.parseIndirectObject;
  L.PDFParser.prototype.parseIndirectObject = function () { currentParser = this; return origRawParse.apply(this, arguments); };
  var currentParser = null;
  var origForStream = L.PDFObjectStreamParser.forStream;
  L.PDFObjectStreamParser.forStream = function (raw, tick) {
    if (!hook) return origForStream.call(this, raw, tick);
    var ref = currentParser && currentParser.__lastRef, h = hook;
    return {
      parseIntoContext: async function () {
        if (h.skip) return;
        var ctx = raw.dict.context;
        var data = await decryptBytes(h.sec, h.key, ref, raw.getContents(), h.sec.stm);
        var before = new Set(ctx.enumerateIndirectObjects().map(function (e) { return e[0].tag; }));
        await origForStream(L.PDFRawStream.of(raw.dict, data), tick).parseIntoContext();
        ctx.enumerateIndirectObjects().forEach(function (e) { if (!before.has(e[0].tag)) h.fromObjStm.add(e[0].tag); });
      }
    };
  };

  /* ---------- public: inspect / decrypt ---------- */
  async function loadRaw(bytes, h) {
    hook = h;
    try { return await L.PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false, throwOnInvalidObject: false }); }
    finally { hook = null; }
  }

  async function inspect(bytes) {
    var doc = await loadRaw(bytes, { skip: true });
    var sec = readSecurity(doc.context);
    if (!sec) return { encrypted: false };
    var k = await getKey(sec, "");
    return { encrypted: true, needsPassword: !k, R: sec.R, P: sec.P };
  }

  async function decrypt(bytes, password) {
    var first = await loadRaw(bytes, { skip: true });
    var sec = readSecurity(first.context);
    if (!sec) return bytes;
    if (sec.R > 6) throw new Error("UNSUPPORTED_REVISION");
    var got = await getKey(sec, password || "");
    if (!got && password) got = await getKey(sec, "");
    if (!got) throw new Error("BAD_PASSWORD");
    var h = { sec: sec, key: got.key, fromObjStm: new Set() };
    var doc = await loadRaw(bytes, h);
    var ctx = doc.context, encTag = sec.ref ? sec.ref.tag : null;
    var all = ctx.enumerateIndirectObjects();
    for (var i = 0; i < all.length; i++) {
      var ref = all[i][0], obj = all[i][1];
      if (ref.tag === encTag || h.fromObjStm.has(ref.tag)) continue;
      var strFn = (function (r) { return async function (s) { return L.PDFHexString.of(toHex(await decryptBytes(sec, got.key, r, s.asBytes(), sec.str))); }; })(ref);
      if (obj instanceof L.PDFRawStream) {
        await walkStrings(obj.dict, strFn);
        if (isType(obj, "XRef")) continue;
        if (!sec.encryptMetadata && isType(obj, "Metadata")) continue;
        var data = await decryptBytes(sec, got.key, ref, obj.getContents(), sec.stm);
        ctx.assign(ref, L.PDFRawStream.of(obj.dict, data));
      } else {
        await walkStrings(obj, strFn);
      }
    }
    delete ctx.trailerInfo.Encrypt;
    if (encTag) ctx.delete(sec.ref);
    return await doc.save({ useObjectStreams: false, updateFieldAppearances: false });
  }

  /* ---------- public: encrypt with AES-128 ---------- */
  // perms: { print, modify, copy, annotate, fillForms, assemble }
  async function encrypt(bytes, userPassword, ownerPassword, perms) {
    perms = perms || {};
    var doc = await L.PDFDocument.load(bytes, { updateMetadata: false });
    var normal = await doc.save({ useObjectStreams: false, updateFieldAppearances: false });
    doc = await L.PDFDocument.load(normal, { updateMetadata: false });
    var ctx = doc.context;
    var bits = 0xFFFFF0C0;
    if (perms.print !== false) bits |= 4 | 2048;
    if (perms.modify !== false) bits |= 8;
    if (perms.copy !== false) bits |= 16 | 512;
    if (perms.annotate !== false) bits |= 32;
    if (perms.fillForms !== false) bits |= 256;
    if (perms.assemble !== false) bits |= 1024;
    var P = bits | 0;
    var id0 = rand(16);
    var up = padPw(latin1(userPassword || "")), op = padPw(latin1(ownerPassword || userPassword || ""));
    // Algorithm 3: O value
    var ok = md5(op);
    for (var i = 0; i < 50; i++) ok = md5(ok);
    var O = rc4(ok, up);
    for (i = 1; i <= 19; i++) O = rc4(xorKey(ok, i), O);
    var sec = { R: 4, V: 4, O: O, P: P, id0: id0, length: 128, encryptMetadata: true };
    var key = key24(sec, up);
    // Algorithm 5: U value
    var U = rc4(key, md5(concat(PAD, id0)));
    for (i = 1; i <= 19; i++) U = rc4(xorKey(key, i), U);
    U = concat(U, new Uint8Array(16));

    var all = ctx.enumerateIndirectObjects();
    for (var j = 0; j < all.length; j++) {
      var ref = all[j][0], obj = all[j][1];
      var k = objKey(sec, key, ref, true);
      var encStr = (function (kk) { return async function (s) { var iv = rand(16); return L.PDFHexString.of(toHex(concat(iv, await aesEncrypt(kk, iv, s.asBytes())))); }; })(k);
      if (obj instanceof L.PDFStream) {
        if (isType(obj, "XRef")) continue;
        var contents = obj.getContents();
        await walkStrings(obj.dict, encStr);
        var iv = rand(16);
        ctx.assign(ref, L.PDFRawStream.of(obj.dict, concat(iv, await aesEncrypt(k, iv, contents))));
      } else if (obj instanceof L.PDFDict || obj instanceof L.PDFArray) {
        await walkStrings(obj, encStr);
      } else if (obj instanceof L.PDFString || obj instanceof L.PDFHexString) {
        ctx.assign(ref, await encStr(obj));
      }
    }
    var cf = ctx.obj({ StdCF: { AuthEvent: "DocOpen", CFM: "AESV2", Length: 16 } });
    var enc = ctx.obj({ Filter: "Standard", V: 4, R: 4, Length: 128, CF: cf, StmF: "StdCF", StrF: "StdCF", P: P });
    enc.set(L.PDFName.of("O"), L.PDFHexString.of(toHex(O)));
    enc.set(L.PDFName.of("U"), L.PDFHexString.of(toHex(U)));
    ctx.trailerInfo.Encrypt = ctx.register(enc);
    var idHex = L.PDFHexString.of(toHex(id0));
    ctx.trailerInfo.ID = ctx.obj([idHex, idHex]);
    return await doc.save({ useObjectStreams: false, updateFieldAppearances: false, addDefaultPage: false });
  }

  window.PDFCrypto = { inspect: inspect, decrypt: decrypt, encrypt: encrypt, _md5: md5 };
})();
