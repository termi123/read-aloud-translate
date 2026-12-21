/**
 * Names the user replaced while reading (popup edit mode): rules {from, to} kept in storage "nameRules"
 * and applied to every page read afterwards (whole words, case-insensitive, in the order they were made).
 */
var UserNames = (function() {
  function escapeRe(s) {return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}

  /** whole-word, case-insensitive pattern ("Bai Youxin" also matches "bai  youxin") */
  function pattern(from) {
    var body = from.trim().split(/\s+/).map(escapeRe).join("\\s+");
    return new RegExp("(?<![\\p{L}\\p{N}])" + body + "(?![\\p{L}\\p{N}])", "giu");
  }

  function valid(r) {return r && typeof r.from == "string" && r.from.trim() && typeof r.to == "string" && r.to.trim()}

  /**
   * apply the rules to texts, one after the other in the order they were made (the order of the list), each on
   * the result of the ones before: a rule was made on text that already had the earlier ones applied ("Lin -> Linh"
   * then "Linh Xi -> Linh Tịch"), so this gives what the user saw while reading. Returns the same array when there
   * is nothing to do.
   */
  function apply(texts, rules) {
    rules = (rules || []).filter(valid);
    if (!rules.length) return texts;
    var res = rules.map(function(r) {return [pattern(r.from), r.to]});   // compiled once, not per paragraph
    return texts.map(function(t) {
      res.forEach(function(r) {t = t.replace(r[0], function() {return r[1]})});
      return t;
    });
  }

  /**
   * Remember "from -> to" (replaces a rule for the same `from`). A rule that produced `from` follows it:
   * "Bai Youxin -> Linh" then "Linh -> Hương" gives "Bai Youxin -> Hương". Returns the new list.
   */
  function add(rules, from, to) {
    from = from.trim(); to = to.trim();
    var low = from.toLowerCase();
    var out = (rules || []).filter(valid).filter(function(r) {return r.from.toLowerCase() != low}).map(function(r) {
      return r.to.toLowerCase() == low ? {from: r.from, to: to} : r;
    });
    if (low != to.toLowerCase()) out.push({from: from, to: to});
    return out;
  }

  /**
   * Rules from the old "nameMap" list (automatic names, removed 08/12/2026): only what the user replaced by
   * hand ({kind: "user"}) is kept.
   */
  function fromOldNameMap(nameMap, rules) {
    var out = (rules || []).filter(valid);
    (nameMap || []).forEach(function(e) {
      if (e && e.kind === "user" && e.variants && e.variants[0] && e.vi) out = add(out, e.variants[0], e.vi);
    });
    return out;
  }

  return {pattern: pattern, apply: apply, add: add, fromOldNameMap: fromOldNameMap};
})();
if (typeof module !== "undefined") module.exports = UserNames;
