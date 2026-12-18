/**
 * Background side of js/page-translate.js (translate the page in place): translates the text the page sends with the
 * translator used for reading aloud (same engines, timeout, backup engine and cache), then applies the names the
 * user replaced (UserNames, storage "nameRules", shared with reading aloud).
 * Messages come with dest "pageTranslate", so the reading-aloud message handlers never see them.
 */
registerMessageListener("pageTranslate", {
  translate: async function(texts) {
    if (!Array.isArray(texts)) throw new Error("Bad request")
    const settings = await getSettings(["translateTarget", "translateSource", "translateEngine", "nameRules"])
    // the popup's translate line belongs to the page being read aloud: leave it as it was
    const note = translator.getNote()
    try {
      const res = await translator.translateTexts(texts.map(String), settings)
      // a part that failed comes back unchanged: report which ones, so the page can try them again
      const untranslated = res.failed ? texts.map((t, i) => res.texts[i] === t ? i : -1).filter(i => i >= 0) : []
      return {texts: UserNames.apply(res.texts, settings.nameRules), untranslated, failedError: res.error || null}
    }
    finally {
      translator.setNote(note && note.text, note && note.isError)
    }
  },

  // a name selected on the page: remember "from -> to" for every page (translated on the page or read aloud);
  // when this very page is being read aloud, the reading picks it up at once
  addName: async function(from, to, pageUrl) {
    from = String(from || "").trim()
    to = String(to || "").trim()
    if (!from || !to) throw new Error("Nothing to replace")
    const settings = await getSettings(["nameRules"])
    await updateSettings({nameRules: UserNames.add(settings.nameRules, from, to)})
    try {
      const doc = activeDoc
      const sameUrl = u => String(u || "").split("#")[0]
      if (doc && sameUrl(await doc.getPageUrl()) == sameUrl(pageUrl)) {
        const speech = await doc.getActiveSpeech()
        if (speech) await doc.replaceWord(from, to, speech.getInfo().position.index)
      }
    }
    catch (err) {
      console.debug("Page translate: reading not updated", err)
    }
    return true
  },
})
