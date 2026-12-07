/**
 * Per-page memory (storage.local, one key per URL): the translated text of each page index and the
 * reading position, so a chapter opened again is not translated again and reading goes on where it stopped.
 * Record: {time, pos: {page, index}, tr: {<pageIndex>: {h, texts}}}
 */
var PageStore = (function() {
  var MAX_PAGES = 200;            // URLs remembered; the oldest are dropped
  var INDEX_KEY = "pageStoreKeys";
  var queue = Promise.resolve();  // one write at a time (position and translation saves overlap)

  function storage() {return brapi.storage.local}

  function keyOf(url) {
    if (!url || !/^(https?|file):/i.test(url)) return null;   // text selections etc. are not pages
    return "page:" + url.split("#")[0];
  }

  // short fingerprint of the source text + translation settings: a changed page is translated again
  function hash(texts, extra) {
    var s = texts.join("\n") + "|" + (extra || ""), h = 5381;
    for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36) + ":" + s.length;
  }

  function get(url) {
    var key = keyOf(url);
    if (!key) return Promise.resolve(null);
    return storage().get(key).then(function(r) {return r[key] || null});
  }

  function serial(fn) {
    var p = queue.then(fn);
    queue = p.catch(function() {});
    return p;
  }

  function update(url, fn) {
    var key = keyOf(url);
    if (!key) return Promise.resolve();
    return serial(function() {
      return storage().get([key, INDEX_KEY]).then(function(r) {
        var rec = fn(r[key] || {tr: {}});
        if (!rec) return;
        rec.time = Date.now();
        var keys = (r[INDEX_KEY] || []).filter(function(k) {return k != key});
        keys.push(key);
        var drop = keys.length > MAX_PAGES ? keys.splice(0, keys.length - MAX_PAGES) : [];
        var items = {}; items[key] = rec; items[INDEX_KEY] = keys;
        return storage().set(items).then(function() {if (drop.length) return storage().remove(drop)});
      });
    });
  }

  function remove(url) {
    var key = keyOf(url);
    if (!key) return Promise.resolve(false);
    return serial(function() {
      return storage().get([key, INDEX_KEY]).then(function(r) {
        var had = !!r[key];
        return storage().remove(key)
          .then(function() {return storage().set({[INDEX_KEY]: (r[INDEX_KEY] || []).filter(function(k) {return k != key})})})
          .then(function() {return had});
      });
    });
  }

  function getTranslation(url, page, h) {
    return get(url).then(function(rec) {
      var t = rec && rec.tr && rec.tr[page];
      return t && t.h == h ? t.texts : null;
    });
  }

  function saveTranslation(url, page, h, texts) {
    return update(url, function(rec) {
      rec.tr = rec.tr || {};
      rec.tr[page] = {h: h, texts: texts};
      return rec;
    });
  }

  function savePosition(url, page, index) {
    return update(url, function(rec) {
      if (rec.pos && rec.pos.page == page && rec.pos.index == index) return null;   // nothing new
      rec.pos = {page: page, index: index};
      return rec;
    });
  }

  function clearPosition(url) {
    return update(url, function(rec) {
      if (!rec.pos) return null;
      delete rec.pos;
      return rec;
    });
  }

  return {keyOf: keyOf, hash: hash, get: get, remove: remove, getTranslation: getTranslation,
    saveTranslation: saveTranslation, savePosition: savePosition, clearPosition: clearPosition};
})();
if (typeof module !== "undefined") module.exports = PageStore;
