/**
 * Background side of js/page-translate.js (translate the page in place): translates the text the page sends with the
 * translator used for reading aloud (same engines, timeout, backup engine and cache).
 * Messages come with dest "pageTranslate", so the reading-aloud message handlers never see them.
 */
registerMessageListener("pageTranslate", {
  translate: async function(texts) {
    if (!Array.isArray(texts)) throw new Error("Bad request")
    const settings = await getSettings(["translateTarget", "translateSource", "translateEngine"])
    // the popup's translate line belongs to the page being read aloud: leave it as it was
    const note = translator.getNote()
    try {
      const res = await translator.translateTexts(texts.map(String), settings)
      // a part that failed comes back unchanged: report which ones, so the page can try them again
      const untranslated = res.failed ? texts.map((t, i) => res.texts[i] === t ? i : -1).filter(i => i >= 0) : []
      return {texts: res.texts, untranslated, failedError: res.error || null}
    }
    finally {
      translator.setNote(note && note.text, note && note.isError)
    }
  }
})
