/**
 * Translate the page in place (like "TWP - Translate Web Pages"): once the page has loaded, a small bar asks
 * whether to translate it; yes replaces the text on the page with the translation, "Bản gốc" puts it back.
 *
 * Self-contained: it only reads settings and asks the background (js/page-translate-bg.js) to translate, using the
 * same translator as reading aloud. It runs once per page load, with no observer left running.
 *
 * Settings (storage.local): pageTranslateHosts = {"host": "always" | "never"}, translateTarget (shared, default vi).
 */
(function() {
  if (window.__readAloudPageTranslate) return;
  window.__readAloudPageTranslate = true;
  if (window.top !== window) return;

  var SKIP = "script, style, noscript, textarea, input, select, option, code, kbd, samp, svg, math, iframe, " +
    "[translate=no], .notranslate, [contenteditable=''], [contenteditable=true], read-aloud-reader, read-aloud-page-translate";
  var BATCH_CHARS = 3000;     // per message to the background (the translator cuts requests itself)
  var PARALLEL = 2;

  var host = location.hostname;
  var target = "vi";
  var bar = null;               // {root, text, buttons}
  var nodes = [];               // [{node, original, translated}]
  var state = "idle";           // idle | translating | translated | original | failed

  if (document.readyState == "complete") setTimeout(start, 800);
  else window.addEventListener("load", function() {setTimeout(start, 800)}, {once: true});

  function start() {
    browser.storage.local.get(["pageTranslateHosts", "translateTarget"]).then(function(s) {
      target = s.translateTarget || "vi";
      var choice = (s.pageTranslateHosts || {})[host];
      if (choice == "never") return;
      return detectLanguage().then(function(lang) {
        if (!lang || sameLanguage(lang, target)) return;
        showBar(lang);
        if (choice == "always") translate();
      });
    }).catch(function(err) {console.debug("Page translate:", err)});
  }

  // ---- language of the page ----------------------------------------------------------------------
  function detectLanguage() {
    var sample = (document.body && document.body.innerText || "").slice(0, 3000);
    if (sample.replace(/\s/g, "").length < 50) return Promise.resolve(null);
    var cjk = (sample.match(/[\u3400-\u9fff\uf900-\ufaff]/g) || []).length;
    var letters = (sample.match(/\p{L}/gu) || []).length || 1;
    var guess = cjk / letters > 0.3 ? "zh" : null;
    var detect = browser.i18n && browser.i18n.detectLanguage ? browser.i18n.detectLanguage(sample) : Promise.resolve(null);
    return detect.then(function(res) {
      var top = res && res.languages && res.languages[0];
      if (top && top.percentage >= 50 && top.language != "und") return top.language;
      return guess || document.documentElement.lang || null;
    }, function() {
      return guess || document.documentElement.lang || null;
    });
  }

  function sameLanguage(a, b) {
    return String(a).toLowerCase().split(/[-_]/)[0] == String(b).toLowerCase().split(/[-_]/)[0];
  }

  function languageName(code) {
    try {
      var name = new Intl.DisplayNames(["vi"], {type: "language"}).of(code);
      return name.charAt(0).toUpperCase() + name.slice(1);
    }
    catch (err) {return code}
  }

  // ---- the bar --------------------------------------------------------------------------------------
  function showBar(lang) {
    var el = document.createElement("read-aloud-page-translate");
    el.className = "no-read-aloud";
    el.setAttribute("aria-hidden", "true");   // not read aloud
    var root = el.attachShadow({mode: "closed"});
    root.innerHTML =
      "<style>" +
      ":host{all:initial;position:fixed;top:8px;left:8px;right:8px;z-index:2147483647;display:flex;justify-content:center;" +
      "pointer-events:none;font:14px/1.3 system-ui,-apple-system,'Segoe UI',Roboto,sans-serif}" +
      ".bar{pointer-events:auto;max-width:640px;display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:8px 10px;background:#fff;color:#222;" +
      "border:1px solid #ccc;border-radius:10px;box-shadow:0 2px 10px rgba(0,0,0,.2)}" +
      ".text{flex:1 1 180px;min-width:0}" +
      ".text.error{color:#c62828}" +
      "button{font:inherit;font-size:13px;padding:4px 10px;border:1px solid #bbb;border-radius:6px;background:#f4f4f4;color:#222;cursor:pointer}" +
      "button.main{background:#1a73e8;border-color:#1a73e8;color:#fff}" +
      "button.x{border:none;background:none;font-size:18px;padding:0 4px;color:#666}" +
      "a{color:#666;font-size:12px;cursor:pointer;text-decoration:underline}" +
      "[hidden]{display:none!important}" +
      "@media (prefers-color-scheme:dark){.bar{background:#2b2b2b;color:#eee;border-color:#555}" +
      "button{background:#3a3a3a;color:#eee;border-color:#555}.text.error{color:#ef9a9a}a,button.x{color:#aaa}}" +
      "</style>" +
      "<div class='bar'>" +
      "<span class='text'></span>" +
      "<button class='main' data-do='translate'>Dịch</button>" +
      "<button data-do='always'>Luôn dịch web này</button>" +
      "<button data-do='retry' hidden>Thử lại</button>" +
      "<button data-do='original' hidden>Bản gốc</button>" +
      "<button data-do='again' hidden>Bản dịch</button>" +
      "<a data-do='never'>Không hỏi web này</a>" +
      "<button class='x' data-do='close' title='Đóng'>×</button>" +
      "</div>";
    bar = {el: el, root: root, text: root.querySelector(".text")};
    setText("Trang này là " + languageName(lang) + ". Dịch sang " + languageName(target) + "?");
    root.addEventListener("click", function(event) {
      var what = event.target && event.target.getAttribute && event.target.getAttribute("data-do");
      if (what) onAction(what);
    });
    (document.body || document.documentElement).appendChild(el);
  }

  function setText(text, isError) {
    bar.text.textContent = text;
    bar.text.title = text;
    bar.text.classList.toggle("error", !!isError);
  }

  function showButtons(names) {
    bar.root.querySelectorAll("[data-do]").forEach(function(b) {
      var name = b.getAttribute("data-do");
      if (name != "close") b.hidden = names.indexOf(name) < 0;
    });
  }

  function onAction(what) {
    if (what == "translate") translate();
    else if (what == "always") {saveChoice("always"); translate()}
    else if (what == "retry") translate();
    else if (what == "original") showOriginal();
    else if (what == "again") showTranslation();
    else if (what == "never") {saveChoice("never"); bar.el.remove()}
    else if (what == "close") bar.el.remove();
  }

  function saveChoice(choice) {
    browser.storage.local.get("pageTranslateHosts").then(function(s) {
      var hosts = s.pageTranslateHosts || {};
      hosts[host] = choice;
      return browser.storage.local.set({pageTranslateHosts: hosts});
    }).catch(console.error);
  }

  // ---- translating the text on the page --------------------------------------------------------------
  function collectNodes() {
    var found = [];
    var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode: function(node) {
        if (!/\p{L}/u.test(node.nodeValue)) return NodeFilter.FILTER_REJECT;
        var parent = node.parentElement;
        if (!parent || parent.closest(SKIP)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    for (var n = walker.nextNode(); n; n = walker.nextNode()) found.push({node: n, original: n.nodeValue, translated: null});
    return found;
  }

  function translate() {
    if (state == "translating") return;
    if (state == "original") return showTranslation();
    if (!nodes.length) nodes = collectNodes();
    var todo = nodes.filter(function(item) {return item.translated == null});
    if (!todo.length) return showTranslation();
    state = "translating";
    showButtons([]);
    var done = nodes.length - todo.length, failed = 0, lastError = null, started = Date.now();
    function progress() {
      setText("Đang dịch… " + Math.round(done * 100 / nodes.length) + "% (" + Math.round((Date.now() - started) / 1000) + " giây)");
    }
    progress();
    var ticker = setInterval(progress, 1000);

    var batches = [], cur = [], len = 0;
    todo.forEach(function(item) {
      var text = item.original.trim();
      if (len + text.length > BATCH_CHARS && cur.length) {batches.push(cur); cur = []; len = 0}
      cur.push(item);
      len += text.length;
    });
    if (cur.length) batches.push(cur);

    var next = 0;
    function worker() {
      if (next >= batches.length) return Promise.resolve();
      var batch = batches[next++];
      return sendTranslate(batch.map(function(item) {return item.original.trim()}))
        .then(function(res) {
          if (res.error) throw new Error(res.error);
          batch.forEach(function(item, i) {
            var t = res.texts && res.texts[i];
            if (t == null || res.untranslated && res.untranslated.indexOf(i) >= 0) {failed++; return}
            item.translated = keepSpaces(item.original, t);
            item.node.nodeValue = item.translated;
            done++;
          });
          if (res.failedError) lastError = res.failedError;
        })
        .catch(function(err) {failed += batch.length; lastError = err.message || String(err)})
        .then(worker);
    }
    var workers = [];
    for (var i = 0; i < PARALLEL; i++) workers.push(worker());
    Promise.all(workers).then(function() {
      clearInterval(ticker);
      var seconds = Math.round((Date.now() - started) / 1000);
      if (failed) {
        state = "failed";
        setText("Dịch lỗi " + failed + "/" + nodes.length + " đoạn (" + (lastError || "lỗi không rõ") + ")", true);
        showButtons(done > 0 ? ["retry", "original"] : ["retry"]);
      }
      else {
        state = "translated";
        setText("Đã dịch sang " + languageName(target) + " (" + seconds + " giây)");
        showButtons(["original"]);
      }
    });
  }

  function sendTranslate(texts) {
    return browser.runtime.sendMessage({dest: "pageTranslate", method: "translate", args: [texts]})
      .then(function(res) {
        if (res && res.error) throw new Error(res.error.message || res.error);
        return res;
      });
  }

  // the text node's own leading/trailing spaces stay, so words do not run together around tags
  function keepSpaces(original, translated) {
    var lead = original.match(/^\s*/)[0], trail = original.match(/\s*$/)[0];
    return lead + translated.trim() + trail;
  }

  function showOriginal() {
    nodes.forEach(function(item) {if (item.translated != null) item.node.nodeValue = item.original});
    state = "original";
    setText("Đang xem bản gốc");
    showButtons(["again"]);
  }

  function showTranslation() {
    nodes.forEach(function(item) {if (item.translated != null) item.node.nodeValue = item.translated});
    state = "translated";
    setText("Đã dịch sang " + languageName(target));
    showButtons(["original"]);
  }
})();
