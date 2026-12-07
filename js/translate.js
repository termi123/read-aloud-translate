/**
 * Free pre-translation + automatic character names (see auto-names.js).
 * Engines:  "gtx"  - Google's classic public endpoint (no key, stable, default)
 *           "html" - EXPERIMENTAL: the endpoint used by Google's web page translator ("translateHtml").
 *                    Paragraphs are sent as <a i=N> items so the model sees neighbouring paragraphs.
 *                    It needs an API key that Google's own public JS contains; if the key or the
 *                    response cannot be read we fall back to "gtx" and leave "html" alone for a while.
 */
var translator = (function() {
  var maxChunk = 1800;          // chars per request
  var cache = makeLru(3000);    // engine|sl>tl:text -> translated

  function makeLru(max) {
    var map = new Map();
    return {
      get: function(k) {
        if (!map.has(k)) return undefined;
        var v = map.get(k);
        map.delete(k); map.set(k, v);
        return v;
      },
      set: function(k, v) {
        map.delete(k); map.set(k, v);
        if (map.size > max) map.delete(map.keys().next().value);
      },
      get size() {return map.size}
    };
  }

  // ---- shared request pool: the page and the PDF prefetch together never exceed maxParallel requests --
  var maxParallel = 4, running = 0, waiting = [];
  function pooled(fn) {
    return new Promise(function(fulfill, reject) {
      waiting.push(function() {
        running++;
        Promise.resolve().then(fn).then(fulfill, reject).finally(function() {running--; pump()});
      });
      pump();
    });
  }
  function pump() {
    while (running < maxParallel && waiting.length) waiting.shift()();
  }

  // the gtx endpoint, pooled and retried
  var GTX = "https://translate.googleapis.com/translate_a/single";
  var gtxBlockedUntil = 0;
  var GTX_COOLDOWN = 10 * 60 * 1000;

  function postGtx(params) {
    var body = new URLSearchParams();
    Object.keys(params).forEach(function(k) {
      [].concat(params[k]).forEach(function(v) {body.append(k, v)});
    });
    return pooled(async function() {
      for (var attempt = 0; ; attempt++) {
        if (Date.now() < gtxBlockedUntil) throw Object.assign(new Error("gtx is blocked by Google for a while"), {blocked: true});
        try {
          var res = await fetch(GTX, {
            method: "POST",
            headers: {"Content-Type": "application/x-www-form-urlencoded;charset=UTF-8"},
            body: body.toString(),
            redirect: "manual"
          });
          // too many requests: Google answers 429, or redirects to its "sorry" (captcha) page
          if (res.status == 429 || res.status == 403 || res.type === "opaqueredirect" || (res.status >= 300 && res.status < 400)) {
            gtxBlockedUntil = Date.now() + GTX_COOLDOWN;
            console.warn("gtx blocked by Google (" + res.status + "), using translateHtml for the next 10 minutes");
            throw Object.assign(new Error("Translate server returns " + res.status), {status: res.status, blocked: true});
          }
          if (!res.ok) throw Object.assign(new Error("Translate server returns " + res.status), {status: res.status});
          return await res.json();
        }
        catch (err) {
          if (err.blocked || attempt >= 2) throw err;
          await new Promise(function(f) {setTimeout(f, (err.status == 429 ? 1500 : 400) * (attempt + 1))});
        }
      }
    });
  }

  async function callGoogle(text, sl, tl) {
    var json = await postGtx({client: "gtx", sl: sl, tl: tl, dt: "t", dj: "0", q: text});
    return {
      text: (json[0] || []).map(function(seg) {return seg[0] || ""}).join(""),
      lang: json[2]
    };
  }

  // ---- splitting ---------------------------------------------------------------------------------
  // a paragraph longer than maxChunk is cut at sentence ends (or, failing that, at a space)
  function splitLong(text) {
    if (text.length <= maxChunk) return [text];
    var sentences = text.match(/[^。！？!?.…]+(?:[。！？!?.…]+["”」』’)\]]*\s*|$)/g) || [text];
    var pieces = [], cur = "";
    sentences.forEach(function(s) {
      while (s.length > maxChunk) {
        var cut = s.lastIndexOf(" ", maxChunk);
        if (cut < maxChunk / 2) cut = maxChunk;
        if (cur) {pieces.push(cur); cur = ""}
        pieces.push(s.slice(0, cut));
        s = s.slice(cut);
      }
      if (cur.length + s.length > maxChunk) {pieces.push(cur); cur = ""}
      cur += s;
    });
    if (cur) pieces.push(cur);
    return pieces.map(function(p) {return p.trim()}).filter(Boolean);
  }

  function chunkTexts(texts) {
    var chunks = [], cur = [], len = 0;
    texts.forEach(function(t, i) {
      if (len + t.length > maxChunk && cur.length) {chunks.push(cur); cur = []; len = 0}
      cur.push(i);
      len += t.length + 1;
    });
    if (cur.length) chunks.push(cur);
    return chunks;
  }

  // ---- experimental "html" engine ------------------------------------------------------------
  var htmlEndpoint = "https://translate-pa.googleapis.com/v1/translateHtml";
  var keySource = "https://translate.googleapis.com/_/translate_http/_/js/k=translate_http.tr.en_US.YusFYy3P_ro.O/am=AAg/d=1/exm=el_conf/ed=1/rs=AN8SPfq1Hb8iJRleQqQc8zhdzXmF9E56eQ/m=el_main";
  var apiKey = null, apiKeyTime = 0, apiKeyPromise = null;
  var htmlDisabledUntil = 0;
  var HTML_COOLDOWN = 15 * 60 * 1000;

  function getApiKey() {
    if (apiKey && Date.now() - apiKeyTime < 20 * 60 * 1000) return Promise.resolve(apiKey);
    if (!apiKeyPromise) {   // one download, however many groups ask at once
      apiKeyPromise = fetch(keySource)
        .then(function(res) {return res.text()})
        .then(function(js) {
          var m = js.match(/['"]x-goog-api-key['"]\s*:\s*['"](\w{39})['"]/i);
          if (!m) throw new Error("translateHtml: api key not found");
          apiKey = m[1]; apiKeyTime = Date.now();
          return apiKey;
        })
        .finally(function() {apiKeyPromise = null});
    }
    return apiKeyPromise;
  }

  function escapeHtml(t) {return t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}
  function unescapeHtml(t) {return t.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&")}

  // Older replies wrap each translated sentence in <b>…</b> followed by the original in <i>…</i>, all inside <a i=N>.
  // Keep only the translated text, grouped by N.
  function parseHtmlReply(reply, count) {
    var body = reply.replace(/<\/?pre[^>]*>/g, "").replace(/<i>[\s\S]*?<\/i>/g, "").replace(/<\/b>\s*<b>/g, " ").replace(/<\/?b>/g, "");
    var parts = new Array(count), re = /<a\s+i\s*=\s*"?(\d+)"?\s*>([\s\S]*?)<\/a>/g, m;
    while ((m = re.exec(body))) {
      var i = Number(m[1]);
      if (i < count) parts[i] = (parts[i] ? parts[i] + " " : "") + unescapeHtml(m[2].replace(/<[^>]+>/g, "")).trim();
    }
    for (var k = 0; k < count; k++) if (parts[k] == null) throw new Error("translateHtml: paragraph " + k + " missing in reply");
    return parts;
  }

  async function translateGroupHtml(group, sl, tl) {
    var key = await getApiKey();
    var html = "<pre>" + group.map(function(t, i) {return "<a i=" + i + ">" + escapeHtml(t) + "</a>"}).join("") + "</pre>";
    var json = await pooled(async function() {
      var res = await fetch(htmlEndpoint, {
        method: "POST",
        headers: {"Content-Type": "application/json+protobuf", "X-goog-api-key": key},
        body: JSON.stringify([[[html], sl, tl], "te"])
      });
      if (!res.ok) {apiKey = null; throw new Error("translateHtml: server returns " + res.status)}
      return res.json();
    });
    var reply = json && json[0] && json[0][0];
    if (typeof reply !== "string") throw new Error("translateHtml: unexpected reply shape");
    return {parts: parseHtmlReply(reply, group.length), lang: json[1] && json[1][0]};
  }

  // translate a group of paragraphs in one request
  async function translateGroup(group, sl, tl, engine) {
    var gtxOk = Date.now() >= gtxBlockedUntil;
    if (!gtxOk || (engine === "html" && Date.now() >= htmlDisabledUntil)) {
      try {return await translateGroupHtml(group, sl, tl)}
      catch (err) {
        if (!gtxOk) {   // gtx blocked by Google: html is all there is, retry it in halves
          if (group.length < 2) throw err;
          var mid = Math.ceil(group.length / 2);
          var halves = await Promise.all([translateGroup(group.slice(0, mid), sl, tl, engine), translateGroup(group.slice(mid), sl, tl, engine)]);
          return {parts: halves[0].parts.concat(halves[1].parts), lang: halves[0].lang || halves[1].lang};
        }
        htmlDisabledUntil = Date.now() + HTML_COOLDOWN;
        console.warn("translateHtml failed, using gtx for the next 15 minutes:", err.message);
      }
    }
    try {return await translateGroupGtx(group, sl, tl)}
    catch (err) {
      // gtx blocked for this computer (too many requests): go on with the html engine
      if (err.blocked) return translateGroup(group, sl, tl, engine);
      throw err;
    }
  }

  // ---- default "gtx" engine: paragraphs joined by newline, split back by newline ----------------
  async function translateGroupGtx(group, sl, tl) {
    var res = await callGoogle(group.join("\n"), sl, tl);
    var parts = res.text.split(/\n/);
    if (parts.length === group.length) return {parts: parts, lang: res.lang};
    if (group.length === 1) return {parts: [res.text.replace(/\s*\n\s*/g, " ")], lang: res.lang};
    // newline structure lost -> translate both halves again, in parallel
    var mid = Math.ceil(group.length / 2);
    var halves = await Promise.all([translateGroupGtx(group.slice(0, mid), sl, tl), translateGroupGtx(group.slice(mid), sl, tl)]);
    return {parts: halves[0].parts.concat(halves[1].parts), lang: halves[0].lang || halves[1].lang};
  }


  // ---- character names (unchanged): remembered in storage so a name stays the same between pages -----
  function loadNames() {
    return new Promise(function(f) {brapi.storage.local.get(["nameMap", "nameReplace"], f)}).catch(function() {return {}});
  }
  function saveNames(state) {
    return new Promise(function(f) {brapi.storage.local.set({nameMap: state}, f)});
  }

  /**
   * @param {string[]} texts
   * @param {{translateTarget?, translateSource?, translateEngine?}} settings
   * @returns {Promise<{texts: string[], translated: boolean}>}
   */
  async function translateTexts(texts, settings) {
    var tl = settings.translateTarget || "vi";
    var sl = settings.translateSource || "auto";
    var engineTag = (settings.translateEngine || "gtx") + "|";

    // pass 1: Chinese names in the source text -> Vietnamese names, before the translator sees them
    var names = await loadNames();
    var replaceNames = names.nameReplace !== false;
    var nameState = names.nameMap || [], nameChanged = false;
    try {
      var sr = AutoNames.applySource(texts, nameState, replaceNames);
      texts = sr.texts; nameState = sr.state; nameChanged = sr.changed;
    }
    catch (err) {console.error("Auto names (source) failed", err)}

    // paragraphs must stay single-line for the newline-split trick; long ones are cut into pieces
    var pieces = [], owner = [];
    texts.forEach(function(t, i) {
      splitLong(t.replace(/\s*\r?\n\s*/g, " ")).forEach(function(p) {pieces.push(p); owner.push(i)});
    });
    var outPieces = new Array(pieces.length);
    var anyTranslated = false;

    var todo = [];
    pieces.forEach(function(t, i) {
      var hit = cache.get(engineTag + sl + ">" + tl + ":" + t);
      if (hit != null) {outPieces[i] = hit; anyTranslated = true}
      else todo.push(i);
    });

    // every chunk at once; the shared pool keeps at most maxParallel requests in flight
    var chunks = chunkTexts(todo.map(function(i) {return pieces[i]})).map(function(c) {
      return c.map(function(k) {return todo[k]});
    });
    await Promise.all(chunks.map(async function(idxs) {
      var r = await translateGroup(idxs.map(function(i) {return pieces[i]}), sl, tl, settings.translateEngine);
      if (r.lang === tl) {   // already in target language, keep as is
        idxs.forEach(function(i) {outPieces[i] = pieces[i]});
        return;
      }
      anyTranslated = true;
      idxs.forEach(function(i, k) {
        outPieces[i] = r.parts[k];
        cache.set(engineTag + sl + ">" + tl + ":" + pieces[i], r.parts[k]);
      });
    }));

    var out = texts.map(function() {return ""});
    outPieces.forEach(function(p, i) {if (p) out[owner[i]] += (out[owner[i]] ? " " : "") + p});

    if (anyTranslated) {
      // pass 2 (fallback): names the translator left as pinyin
      try {
        if (await AutoNames.enrichPinyin(nameState, 20)) nameChanged = true;
        var mg = AutoNames.merge(nameState);
        nameState = mg.state; nameChanged = nameChanged || mg.changed;
        var pr = AutoNames.apply(out, nameState, replaceNames);
        out = pr.texts; nameState = pr.state; nameChanged = nameChanged || pr.changed;
      }
      catch (err) {console.error("Auto names (pinyin) failed", err)}
    }
    // what the user replaced while reading (popup edit mode), on the text as it is shown
    if (anyTranslated) out = AutoNames.applyUser(out, nameState);
    if (nameChanged) await saveNames(nameState);
    return {texts: out, translated: anyTranslated};
  }

  return {
    translateTexts: translateTexts,
    postGtx: postGtx,
    parseHtmlReply: parseHtmlReply,
    splitLong: splitLong,
    cacheSize: function() {return cache.size}
  };
})();
