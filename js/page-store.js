/**
 * Per-page memory (storage.local), so a chapter opened again is not translated again and reading goes on
 * where it stopped. Two keys per URL, so that saving the position (every sentence) never rewrites the
 * translated text:
 *   "page:<url>" = {time, tr: {<pageIndex>: {h, texts}}}   translation, written once per page
 *   "pos:<url>"  = {page, index, time}                       reading position, a few bytes
 * "pageStoreKeys" lists the URLs (as "page:<url>"), oldest first; only the last MAX_PAGES are kept.
 */
var PageStore = (function() {
  var MAX_PAGES = 200;
  var INDEX_KEY = "pageStoreKeys";
  var queue = Promise.resolve();  // one write at a time
  var indexCache = null;          // copy of the URL list, so checks need no storage read

  function storage() {return brapi.storage.local}

  function keyOf(url) {
    if (!url || !/^(https?|file):/i.test(url)) return null;   // text selections etc. are not pages
    return "page:" + url.split("#")[0];
  }
  function posKeyOf(key) {return "pos:" + key.slice(5)}

  // short fingerprint of the source text + translation settings: a changed page is translated again
  function hash(texts, extra) {
    var s = texts.join("\n") + "|" + (extra || ""), h = 5381;
    for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36) + ":" + s.length;
  }

  function serial(fn) {
    var p = queue.then(fn);
    queue = p.catch(function() {});
    return p;
  }

  function getIndex() {
    if (indexCache) return Promise.resolve(indexCache);
    return storage().get(INDEX_KEY).then(function(r) {return indexCache = r[INDEX_KEY] || []});
  }

  // put `key` last in the URL list; drop the oldest URLs (both their keys)
  function touch(key) {
    return getIndex().then(function(keys) {
      if (keys[keys.length - 1] == key) return;
      keys = keys.filter(function(k) {return k != key});
      keys.push(key);
      var drop = keys.length > MAX_PAGES ? keys.splice(0, keys.length - MAX_PAGES) : [];
      indexCache = keys;
      return storage().set({[INDEX_KEY]: keys}).then(function() {
        if (drop.length) return storage().remove(drop.concat(drop.map(posKeyOf)));
      });
    });
  }

  function has(url) {
    var key = keyOf(url);
    if (!key) return Promise.resolve(false);
    return getIndex().then(function(keys) {return keys.indexOf(key) >= 0});
  }

  function getPosition(url) {
    var key = keyOf(url);
    if (!key) return Promise.resolve(null);
    var pk = posKeyOf(key);
    return storage().get(pk).then(function(r) {return r[pk] || null});
  }

  function getTranslation(url, page, h) {
    var key = keyOf(url);
    if (!key) return Promise.resolve(null);
    return storage().get(key).then(function(r) {
      var t = r[key] && r[key].tr && r[key].tr[page];
      return t && t.h == h ? t.texts : null;
    });
  }

  function saveTranslation(url, page, h, texts) {
    var key = keyOf(url);
    if (!key) return Promise.resolve();
    return serial(function() {
      return storage().get(key).then(function(r) {
        var rec = r[key] || {tr: {}};
        rec.tr = rec.tr || {};
        rec.tr[page] = {h: h, texts: texts};
        rec.time = Date.now();
        return storage().set({[key]: rec}).then(function() {return touch(key)});
      });
    });
  }

  // a few bytes, no read first: cheap enough to call at every sentence
  function savePosition(url, page, index) {
    var key = keyOf(url);
    if (!key) return Promise.resolve();
    return serial(function() {
      return storage().set({[posKeyOf(key)]: {page: page, index: index, time: Date.now()}})
        .then(function() {return touch(key)});
    });
  }

  function clearPosition(url) {
    var key = keyOf(url);
    if (!key) return Promise.resolve();
    return serial(function() {return storage().remove(posKeyOf(key))});
  }

  function remove(url) {
    var key = keyOf(url);
    if (!key) return Promise.resolve(false);
    return serial(function() {
      return getIndex().then(function(keys) {
        var had = keys.indexOf(key) >= 0;
        indexCache = keys.filter(function(k) {return k != key});
        return storage().remove([key, posKeyOf(key)])
          .then(function() {return storage().set({[INDEX_KEY]: indexCache})})
          .then(function() {return had});
      });
    });
  }

  return {keyOf: keyOf, hash: hash, has: has, getPosition: getPosition, remove: remove, getTranslation: getTranslation,
    saveTranslation: saveTranslation, savePosition: savePosition, clearPosition: clearPosition};
})();
if (typeof module !== "undefined") module.exports = PageStore;
