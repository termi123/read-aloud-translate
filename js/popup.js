
var queryString = getQueryString()

const playbackEstimate = createPlaybackEstimate()

maintainPlaybackWakeLock(async () => await bgPageInvoke("getPlaybackState") == "PLAYING")

$(function() {
  if (queryString.isPopup) $("body").addClass("is-popup")
  else getCurrentTab().then(function(currentTab) {return updateSettings({readAloudTab: currentTab.id})})

  $("#btnPlay").click(onPlay);
  $("#btnPause").click(onPause);
  $("#btnStop").click(onStop);
  $("#btnSettings").click(onSettings);
  $("#btnForward").click(onForward);
  $("#btnRewind").click(onRewind);
  $("#decrease-font-size").click(changeFontSize.bind(null, -1));
  $("#increase-font-size").click(changeFontSize.bind(null, +1));
  $("#decrease-window-size").click(changeWindowSize.bind(null, -1));
  $("#increase-window-size").click(changeWindowSize.bind(null, +1));
  $("#toggle-dark-mode").click(toggleDarkMode);
  $("#btnEdit").click(() => setEditMode(!editMode));
  $("#btnClear").click(onClearPage);
  $("#btnRetryTranslate").click(onRetryTranslation);
  $("#replace-apply").click(applyReplace);
  $("#replace-cancel").click(hideReplaceMenu);
  // selectionchange covers mouse drags that end outside the text and the handles of touch screens;
  // while a mouse button is held the menu waits for its release
  const listen = (target, type, fn) => target && target.addEventListener && target.addEventListener(type, fn)
  listen(document, "selectionchange", () => {
    clearTimeout(selectionTimer)
    selectionTimer = setTimeout(onTextSelected, mouseHeld ? 0 : 400)
  })
  listen(document, "mousedown", e => {if (e.button == 0) mouseHeld = true})
  listen(document, "mouseup", () => {if (mouseHeld) {mouseHeld = false; onTextSelected()}})
  for (const id of ["replace-from", "replace-to"]) {
    listen(document.getElementById(id), "keydown", e => {
      if (e.key == "Enter") applyReplace()
      else if (e.key == "Escape") hideReplaceMenu()
    })
  }
  for (const [id, key] of [
    ["decrease-font-size", "smaller_text"],
    ["increase-font-size", "larger_text"],
    ["decrease-window-size", "smaller_popup"],
    ["increase-window-size", "larger_popup"],
    ["toggle-dark-mode", "toggle_dark_mode"],
  ]) {
    const label = brapi.i18n.getMessage(`playback_status_${key}`)
    $("#" + id).attr({title: label, "aria-label": label})
  }
  const reportLabel = brapi.i18n.getMessage("playback_status_report_issue")
  $("#report-issue").text(reportLabel)

  const controlsToggle = document.getElementById("toggle-reading-controls")
  const controlsLabel = brapi.i18n.getMessage("playback_status_reading_controls")
  controlsToggle.setAttribute("aria-label", controlsLabel)
  controlsToggle.title = controlsLabel
  controlsToggle.addEventListener("click", () => {
    const toolbar = document.getElementById("toolbar")
    toolbar.hidden = !toolbar.hidden
    controlsToggle.setAttribute("aria-expanded", String(!toolbar.hidden))
  })

  new ResizeObserver(entries => {
    const controls = entries[0].target
    const height = controls.hidden ? 0 : controls.getBoundingClientRect().height
      + parseFloat(getComputedStyle(controls).marginTop)
    document.body.style.setProperty("--playback-status-height", `${height}px`)
  }).observe(document.getElementById("reading-controls"));
  const footer = document.getElementById("footer")
  // Return the former always-visible footer line to the reading pane.
  document.body.style.setProperty("--footer-line-height", getComputedStyle(footer).lineHeight)
  new ResizeObserver(() => {
    const style = getComputedStyle(footer)
    const height = style.display === "none" ? 0 : footer.getBoundingClientRect().height
      + parseFloat(style.marginTop)
    document.body.style.setProperty("--announcement-height", `${height}px`)
  }).observe(footer)


  updateButtons()
    .then(getSettings.bind(null, ["showHighlighting", "readAloudTab"]))
    .then(function(settings) {
      if (settings.showHighlighting == 3 && queryString.isPopup) {
        return getActiveTab()
          .then(tab => bgPageInvoke("activateReader", [tab.id]))
          .then(window.close)
      }
      if (settings.showHighlighting == 2 && queryString.isPopup) {
        return getActiveTab()
          .then(function(activeTab) {
            var url = brapi.runtime.getURL("popup.html?tab=" + activeTab.id)
            return (settings.readAloudTab ? Promise.resolve() : Promise.reject("No readAloudTab"))
              .then(function() {return updateTab(settings.readAloudTab, {url: url, active: true})})
              .then(function(tab) {return updateWindow(tab.windowId, {focused: true})})
              .catch(function() {
                return createWindow({
                  url: url,
                  focused: true,
                  type: "popup",
                  width: 500,
                  height: 600,
                })
              })
          })
          .then(window.close)
      }
      else {
        return bgPageInvoke("getPlaybackState")
          .then(function(state) {
            if (queryString.autoplay == "0" || (state != "PAUSED" && state != "STOPPED")) return
            if (state == "STOPPED") return $("#btnPlay").click()
            // a page waiting after a failed translation is not started by opening the popup
            return bgPageInvoke("getTranslateNote").catch(() => null)
              .then(function(note) {if (!(note && note.isError)) $("#btnPlay").click()})
          })
      }
    })
  // no polling while the popup is not visible (phone screen off, popup tab in the background)
  setInterval(() => { if (!document.hidden) updateButtons() }, 500);
  listen(document, "visibilitychange", () => { if (!document.hidden) updateButtons() });

  refreshSize();
});



function handleError(err) {
  if (!err) return;
  if (/^{/.test(err.message)) {
    var errInfo = JSON.parse(err.message);

    $("#status").html(formatError(errInfo)).show();
    $("#status a").click(function() {
      switch ($(this).attr("href")) {
        case "#request-permissions":
          createTabAndClosePopup("firefox-perm.html?perms=" + encodeURIComponent(JSON.stringify(errInfo.perms)))
          break;
        case "#sign-in":
          getBackgroundPage()
            .then(callMethod("getAuthToken", {interactive: true}))
            .then(function(token) {
              if (token) $("#btnPlay").click();
            })
            .catch(function(err) {
              $("#status").text(err.message).show();
            })
          break;
        case "#auth-wavenet":
          createTabAndClosePopup("firefox-perm.html?perms=" + encodeURIComponent(JSON.stringify(config.wavenetPerms)) + "&then=auth-wavenet")
          break;
        case "#user-gesture":
          getBackgroundPage()
            .then(callMethod("userGestureActivate"))
            .then(function() {
              $("#btnPlay").click();
            })
          break;
        case "#open-pdf-viewer":
          createTabAndClosePopup(config.pdfViewerUrl)
          break
        case "#connect-phone":
          location.href = "connect-phone.html"
          break
      }
    })
  }
  else {
    $("#status").text(err.message).show();
  }
}

function createTabAndClosePopup(url) {
  brapi.tabs.create({url})
    .then(() => {
      if (queryString.isPopup) window.close()
    })
    .catch(handleError)
}



function updateButtons() {
    const shown = $("#highlight")
    return Promise.all([
      getSettings(["showHighlighting"]),
      bgPageInvoke("getPlaybackState"),
      bgPageInvoke("getSpeechInfo", [shown.data("texts") ? shown.data("textsVersion") : null]),
      bgPageInvoke("getPlaybackError"),
      bgPageInvoke("getTranslateNote")
    ])
  .then(spread(function(settings, state, speech, playbackErr, translateNote) {
    // texts left out by the background: they are the ones already shown
    if (speech && speech.texts == null) speech.texts = shown.data("texts") || []
    const showHighlighting = settings.showHighlighting != null ? Number(settings.showHighlighting) : defaults.showHighlighting

    if (playbackErr) handleError(playbackErr)
    updatePlaybackStatus(state, speech)
    $("body").toggleClass("is-stopped", state == "STOPPED");

    $("#imgLoading").toggle(state == "LOADING");
    $("#btnSettings").toggle(state == "STOPPED");
    $("#btnPlay").toggle(state == "PAUSED" || state == "STOPPED");
    $("#btnPause").toggle(state == "PLAYING");
    $("#btnStop").toggle(state == "PAUSED" || state == "PLAYING" || state == "LOADING");
    $("#btnForward, #btnRewind").toggle(state == "PLAYING" || state == "PAUSED");
    $("#btnEdit").toggle(state == "PLAYING" || state == "PAUSED" || editMode);
    updateClearButton(state);
    updateTranslateNote(state, translateNote);
    if (state == "STOPPED" && editMode) {pausedForEdit = false; setEditMode(false)}

    if ((showHighlighting == 1 || showHighlighting == 2) && (state == "LOADING" || state == "PAUSED" || state == "PLAYING") && speech) {
      $("body").addClass("has-highlight")
      $("#highlight").show()
      updateHighlighting(speech)
    }
    else {
      $("body").removeClass("has-highlight")
      $("#highlight").hide()
    }
  }))
}

// one line under the buttons: translating progress, or why the translation failed (full text in the tooltip)
function updateTranslateNote(state, note) {
  const elem = document.getElementById("translate-note")
  if (!elem) return
  const show = !!note && state != "STOPPED"
  elem.hidden = !show
  if (!show) return
  const text = document.getElementById("translate-note-text")
  if (text.textContent != note.text) {
    text.textContent = note.text
    text.title = note.text
  }
  elem.classList.toggle("error", !!note.isError)
  document.getElementById("btnRetryTranslate").hidden = !note.isError
}

// "Thử lại": translate the page again; parts translated already come from the cache, only failed parts are sent
function onRetryTranslation() {
  const btn = document.getElementById("btnRetryTranslate")
  btn.hidden = true
  bgPageInvoke("retryTranslation").catch(handleError)
}

function updateHighlighting(speech) {
  var elem = $("#highlight");
  if (elem.data("texts") === speech.texts) {}   // left out by the background: unchanged
  else if (!elem.data("texts")
    || elem.data("texts").length != speech.texts.length
    || elem.data("texts").some((text,i) => text != speech.texts[i])
  ) {
    elem.css("direction", speech.isRTL ? "rtl" : "")
      .data({texts: speech.texts, textsVersion: speech.textsVersion, position: null})
      .empty()
    for (let i=0; i<speech.texts.length; i++) {
      makeSpan(speech.texts[i])
        .css("cursor", "pointer")
        .click(onSeek.bind(null, i))
        .appendTo(elem)
     }
  }
  else elem.data("textsVersion", speech.textsVersion)   // same texts in a new Speech

  const pos = speech.position
  if (!elem.data("position") || positionDiffers(elem.data("position"), pos)) {
    elem.data("position", pos);
    elem.find(".active").removeClass("active");
    const child = elem.children().eq(pos.index)
    const section = pos.word
    if (section) {
      child.empty()
      const text = speech.texts[pos.index]
      let span
      if (section.startIndex > 0) {
        makeSpan(text.slice(0, section.startIndex))
          .appendTo(child)
      }
      if (section.endIndex > section.startIndex) {
        span = makeSpan(text.slice(section.startIndex, section.endIndex))
          .addClass("active")
          .appendTo(child)
      }
      if (text.length > section.endIndex) {
        makeSpan(text.slice(section.endIndex))
          .appendTo(child)
      }
      if (span) scrollIntoView(span, elem)
    }
    else {
      child.addClass("active")
      scrollIntoView(child, elem)
    }
  }
}

function makeSpan(text) {
  const html = escapeHtml(text).replace(/\r?\n/g, "<br/>")
  return $("<span>").html(html)
}

function positionDiffers(left, right) {
  function rangeDiffers(a, b) {
    if (a == null && b == null) return false
    if (a != null && b != null) return a.startIndex != b.startIndex || a.endIndex != b.endIndex
    return true
  }
  return left.index != right.index ||
    rangeDiffers(left.paragraph, right.paragraph) ||
    rangeDiffers(left.sentence, right.sentence) ||
    rangeDiffers(left.word, right.word)
}

function scrollIntoView(child, scrollParent) {
  const childTop = child.offset().top - scrollParent.offset().top
  const childBottom = childTop + child.outerHeight()
  if (childTop < 0 || childBottom >= scrollParent.height())
    scrollParent.animate({scrollTop: scrollParent[0].scrollTop + childTop - 10})
}



function onPlay() {
  $("#status").hide();
  (queryString.tab ? bgPageInvoke("playTab", [Number(queryString.tab)]) : bgPageInvoke("playTab"))
    .then(updateButtons)
    .catch(handleError)
}

function onPause() {
  bgPageInvoke("pause")
    .then(updateButtons)
    .catch(handleError)
}

function onStop() {
  bgPageInvoke("stop")
    .then(updateButtons)
    .catch(handleError)
}

function onSettings() {
  location.href = "options.html?referer=popup.html" + (queryString.isPopup ? "&isPopup=" + queryString.isPopup : "")
}

function onForward() {
  bgPageInvoke("forward")
    .then(updateButtons)
    .catch(handleError)
}

function onRewind() {
  bgPageInvoke("rewind")
    .then(updateButtons)
    .catch(handleError)
}

function onSeek(n) {
  if (editMode) return    // in edit mode a click selects text instead
  bgPageInvoke("seek", [n])
    .catch(handleError)
}

// ---- edit mode: select a word or a few words ("Bai Youxin") and replace them everywhere ----------
let editMode = false, pausedForEdit = false, editSelection = null, selectionTimer = null, mouseHeld = false
const isTouch = typeof matchMedia == "function" && matchMedia("(pointer: coarse)").matches

function setEditMode(on) {
  editMode = on
  $("body").toggleClass("edit-mode", on)
  hideReplaceMenu()
  if (on) {
    // stop the text from moving while words are selected
    bgPageInvoke("getPlaybackState")
      .then(state => {
        if (state == "PLAYING" || state == "LOADING") {pausedForEdit = true; return bgPageInvoke("pause")}
      })
      .then(updateButtons)
      .catch(handleError)
  }
  else {
    window.getSelection().removeAllRanges()
    if (pausedForEdit) {pausedForEdit = false; onPlay()}
  }
}

function onTextSelected() {
  if (!editMode || mouseHeld) return
  const sel = window.getSelection()
  if (!sel || !sel.rangeCount) return
  const text = sel.toString().replace(/\s+/g, " ").trim()
  const range = sel.getRangeAt(0)
  const box = document.getElementById("highlight")
  // focus moving into the menu also changes the selection: only selections in the text count
  if (!text || text.length > 80 || !box.contains(range.startContainer)) return
  // which text (span) the selection starts in: reading resumes there
  let node = range.startContainer
  while (node && node.parentNode !== box) node = node.parentNode
  const index = Math.max(0, Array.prototype.indexOf.call(box.children, node))
  const menuOpen = !$("#replace-menu").prop("hidden")
  const fromInput = $("#replace-from"), toInput = $("#replace-to")
  // the menu follows the selection (touch handles being dragged) until the user types in it
  if (menuOpen && editSelection && fromInput.val() != editSelection.text) return
  const sameTo = !menuOpen || toInput.val() == (editSelection && editSelection.text)
  editSelection = {text, index}
  fromInput.val(text)
  if (sameTo) toInput.val(text)
  if (!menuOpen) showReplaceMenu(range.getBoundingClientRect())
}

function showReplaceMenu(rect) {
  const menu = $("#replace-menu")
  menu.prop("hidden", false)
  const w = menu.outerWidth(), h = menu.outerHeight()
  let top = rect.bottom + 6
  if (top + h > window.innerHeight - 4) top = Math.max(4, rect.top - h - 6)
  const left = Math.min(Math.max(4, rect.left), window.innerWidth - w - 4)
  menu.css({top, left})
  // on a phone the keyboard would hide the selection handles: the user taps the field when ready
  if (!isTouch) $("#replace-to").trigger("focus").trigger("select")
}

function hideReplaceMenu() {
  $("#replace-menu").prop("hidden", true)
  editSelection = null
}

function applyReplace() {
  const from = $("#replace-from").val().replace(/\s+/g, " ").trim()
  const to = $("#replace-to").val().replace(/\s+/g, " ").trim()
  if (!editSelection || !from || !to) return
  if (to == from) return hideReplaceMenu()
  const text = from, index = editSelection.index
  hideReplaceMenu()
  bgPageInvoke("replaceWord", [text, to, index])
    .then(() => {
      pausedForEdit = false    // reading goes on from the selected text
      setEditMode(false)
      return updateButtons()
    })
    .catch(handleError)
}

function changeFontSize(delta) {
  getSettings(["highlightFontSize"])
    .then(function(settings) {
      var newSize = (settings.highlightFontSize || defaults.highlightFontSize) + delta;
      if (newSize >= 1 && newSize <= 8) return updateSettings({highlightFontSize: newSize}).then(refreshSize);
    })
    .catch(handleError)
}

function changeWindowSize(delta) {
  getSettings(["highlightWindowSize"])
    .then(function(settings) {
      var newSize = (settings.highlightWindowSize || defaults.highlightWindowSize) + delta;
      if (newSize >= 1 && newSize <= 3) return updateSettings({highlightWindowSize: newSize}).then(refreshSize);
    })
    .catch(handleError)
}

function refreshSize() {
  return getSettings(["highlightFontSize", "highlightWindowSize"])
    .then(function(settings) {
      var fontSize = getFontSize(settings);
      var windowSize = getWindowSize(settings);
      $("#highlight").css({
        "font-size": fontSize,
      })
      if (queryString.isPopup) $("#highlight").css({
        width: isMobileOS() ? "100%" : windowSize[0],
        height: `calc(${windowSize[1]}px - 8px + var(--footer-line-height, 0px) - var(--playback-status-height, 0px) - var(--announcement-height, 0px))`
      })
    })
  function getFontSize(settings) {
    switch (settings.highlightFontSize || defaults.highlightFontSize) {
      case 1: return ".9em";
      case 2: return "1em";
      case 3: return "1.1em";
      case 4: return "1.2em";
      case 5: return "1.3em";
      case 6: return "1.4em";
      case 7: return "1.5em";
      default: return "1.6em";
    }
  }
  function getWindowSize(settings) {
    switch (settings.highlightWindowSize || defaults.highlightWindowSize) {
      case 1: return [430, 380];
      case 2: return [550, 470];
      default: return [750, 500];
    }
  }
}

function toggleDarkMode() {
  const darkMode = document.body.classList.toggle("dark-mode")
  updateSettings({darkMode})
}

function updatePlaybackStatus(state, speech) {
  const active = state === "PLAYING" || state === "PAUSED" || state === "LOADING"
  const panel = document.getElementById("playback-status")
  panel.hidden = !active
  document.getElementById("reading-controls").hidden = !active
  const estimate = playbackEstimate.update(state, speech, performance.now())
  if (!active) {
    panel.open = false
    document.getElementById("toolbar").hidden = true
    document.getElementById("toggle-reading-controls").setAttribute("aria-expanded", "false")
    return
  }
  const message = (key, value) => brapi.i18n.getMessage(`playback_status_${key}`, value)
  const uiLanguage = brapi.i18n.getUILanguage()
  const voice = speech?.voiceName || message("preparing_voice")
  $("#playback-voice").text(voice)
  let progress = estimate ? new Intl.NumberFormat(uiLanguage, {style: "percent"}).format(estimate.percent / 100) : ""
  if (estimate?.seconds != null) {
    progress = estimate.seconds < 60 ? message("less_than_minute")
      : message("minutes_left", new Intl.NumberFormat(uiLanguage).format(Math.ceil(estimate.seconds / 60)))
  }
  if (state === "LOADING") progress = speech?.engine ? message("loading_engine", speech.engine) : message("loading")
  else if (state === "PAUSED") progress = message("paused") + (progress ? ` · ${progress}` : "")
  $("#playback-progress").text(progress)
  const languageName = code => {
    if (!code) return message("unavailable")
    try { return new Intl.DisplayNames([uiLanguage], {type: "language"}).of(code) }
    catch { return code }
  }
  $("#playback-details").text([
    message("detected_language", languageName(speech?.detectedLang)),
    speech?.voiceLanguages?.length ? message("reading_language", new Intl.ListFormat(uiLanguage).format(speech.voiceLanguages.map(languageName))) : null,
    message("voice", voice),
    speech?.voiceLocation ? message("processing", message(speech.voiceLocation)) : null,
  ].filter(Boolean).join("\n"))
}

// "clear" button: forget the saved translation + reading position of this page only
let clearCheck = null
function updateClearButton(state) {
  if (state == "PLAYING" || state == "PAUSED") return $("#btnClear").show()
  if (state != "STOPPED") return $("#btnClear").hide()
  if (clearCheck) return
  clearCheck = bgPageInvoke("hasPageMemory")
    .then(has => $("#btnClear").toggle(!!has), () => $("#btnClear").hide())
    .finally(() => setTimeout(() => clearCheck = null, 2000))
}

function onClearPage() {
  if (editMode) {pausedForEdit = false; setEditMode(false)}
  bgPageInvoke("clearPageMemory")
    .then(() => {$("#btnClear").hide(); return updateButtons()})
    .catch(handleError)
}
