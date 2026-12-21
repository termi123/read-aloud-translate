
var queryString = getQueryString();


const voicesPopulated$ = rxjs.combineLatest([
  voices$,
  observeSetting("languages"),
  brapi.i18n.getAcceptLanguages().catch(err => {console.error(err); return []}),
  domReady()
]).pipe(
  rxjs.tap(([voices, languages, acceptLangs]) => populateVoices(voices, {languages}, acceptLangs)),
  rxjs.share()
)

rxjs.combineLatest([
  observeSetting("voiceName"),
  voicesPopulated$
]).subscribe(([voiceName]) => {
  $("#voices").val(voiceName || "")
})


Promise.all([
  getSettings(),
  domReady()
])
  .then(([settings]) => {
  setI18nText();
  initSettingInfoPopup("voice-info-button", "voice-info", "voices", "options_voice_information")
  initSettingInfoPopup("rate-info-button", "rate-warning", "rate", "options_rate_information")
  updateDependents(settings);

  const optionsMenu = document.getElementById("options-menu")
  document.addEventListener("click", event => {
    if (!optionsMenu.contains(event.target)) optionsMenu.open = false
  })
  document.addEventListener("focusin", event => {
    if (!optionsMenu.contains(event.target)) optionsMenu.open = false
  })
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && optionsMenu.open) {
      optionsMenu.open = false
      optionsMenu.querySelector("summary").focus()
      event.preventDefault()
    }
  })

  //close button
  if (queryString.referer) {
    $("button.close").show()
      .click(function() {
        history.back();
      })
  }

  //account button
  $("#account-button")
    .click(function() {
      getAuthToken({interactive: true})
        .then(function(token) {
          createTabAndClosePopup(config.webAppUrl + "/premium-voices.html?t=" + token)
        })
        .catch(handleError)
      return false;
    })

  //logout button
  $("#logout-button")
    .click(function() {
      clearAuthToken()
        .then(function() {
          showAccountInfo(null);
        })
        .catch(console.error)
      return false;
    })


  //rate slider
  createSlider($("#rate").get(0), Math.log(settings.rate || defaults.rate) / Math.log($("#rate").data("pow")), function(value) {
    value = Math.pow($("#rate").data("pow"), value);
    $("#rate-input").val(value.toFixed(3));
    saveSettings({rate: Number($("#rate-input").val())});
  })

  //pitch slider
  createSlider($("#pitch").get(0), settings.pitch || defaults.pitch, function(value) {
    saveSettings({pitch: value});
  })

  //volume slider
  createSlider($("#volume").get(0), settings.volume || defaults.volume, function(value) {
    saveSettings({volume: value});
  })


  //voices
  $("#voices")
    .change(function() {
      var voiceName = $(this).val();
      if (voiceName == "@custom") createTabAndClosePopup("custom-voices.html")
      else if (voiceName == "@languages") createTabAndClosePopup("languages.html")
      else if (voiceName == "@piper") bgPageInvoke("managePiperVoices")
      else if (voiceName == "@supertonic") bgPageInvoke("manageSupertonicVoices")
      else if (voiceName == "@pockettts") bgPageInvoke("managePocketTtsVoices")
      else if (voiceName == "@nghitts") bgPageInvoke("manageNghiTtsVoices")
      else saveSettings({voiceName: voiceName});
    });
  $("#languages-edit-button").click(function() {
    createTabAndClosePopup("languages.html")
  })


  //rate input
  $("#rate-edit-button").click(function() {
    $("#rate, #rate-input-div").toggle();
  });
  $("#rate-input")
    .val(settings.rate || defaults.rate)
    .change(function() {
      var val = $(this).val().trim();
      if (isNaN(val)) $(this).val(1);
      else if (val < .1) $(this).val(.1);
      else if (val > 10) $(this).val(10);
      else $("#rate-edit-button").hide();
      saveSettings({rate: Number($("#rate-input").val())});
    });


  //showHighlighting
  $("#show-highlighting")
    .val(settings.showHighlighting || defaults.showHighlighting)
    .change(function() {
      saveSettings({showHighlighting: $(this).val()})
    })


  //voiceTest
  const demoSpeech = {
    get(language) {
      return this[language] || (
        this[language] = ajaxGet(config.serviceUrl + "/read-aloud/get-demo-speech-text/" + language).then(JSON.parse)
      )
    }
  }
  const voiceTestSubject = new rxjs.Subject()
  voiceTestSubject.pipe(
    rxjs.switchScan(state =>
      rxjs.iif(
        () => state == "STOPPED",
        //play
        rxjs.defer(() => {
          return voices$.pipe(rxjs.take(1))
        }).pipe(
          rxjs.exhaustMap(voices => {
            const voiceName = $("#voices").val()
            const voice = voiceName && findVoiceByName(voices, voiceName)
            const locale = parseLocaleCode(voice && voice.lang || "en-US")
            return rxjs.defer(() => demoSpeech.get(locale.language)).pipe(
              rxjs.exhaustMap(speech => bgPageInvoke("playText", [speech.text, {lang: locale.language}]))
            )
          }),
          rxjs.exhaustMap(() =>
            rxjs.timer(100, 500).pipe(
              rxjs.exhaustMap(() => bgPageInvoke("getPlaybackState")),
              rxjs.takeWhile(state => state != "STOPPED", true)
            )
          )
        ),
        //stop
        rxjs.defer(() => bgPageInvoke("stop")).pipe(
          rxjs.map(() => "STOPPED")
        )
      ),
      "STOPPED"
    ),
    rxjs.startWith("STOPPED"),
    rxjs.switchMap(state =>
      rxjs.iif(
        () => state == "STOPPED",
        rxjs.defer(() => bgPageInvoke("getPlaybackError")).pipe(
          rxjs.map(playbackError => ({state, playbackError}))
        ),
        rxjs.of({state})
      )
    )
  ).subscribe({
    next({state, playbackError}) {
      $("#test-voice .spinner").toggle(state == "LOADING")
      $("#test-voice [data-i18n]").text(
        brapi.i18n.getMessage(state == "STOPPED" ? "options_test_button" : "options_stop_button")
      )
      if (state == "STOPPED" && playbackError) handleError(playbackError)
      else $("#status").hide()
    },
    error: handleError
  })


  //translation
  $("#translate-enabled").val(settings.translateEnabled === false ? "false" : "true")
    .change(function() {
      var on = JSON.parse($(this).val())
      $(".translate-visible").toggle(on)
      saveSettings({translateEnabled: on}).catch(console.error)
    })
  $(".translate-visible").toggle(settings.translateEnabled !== false)
  $("#translate-target").val(settings.translateTarget || "vi")
    .change(function() {saveSettings({translateTarget: $(this).val()}).catch(console.error)})
  $("#translate-source").val(settings.translateSource || "auto")
    .change(function() {saveSettings({translateSource: $(this).val()}).catch(console.error)})
  $("#translate-engine").val(settings.translateEngine || "gtx")
    .change(function() {saveSettings({translateEngine: $(this).val()}).catch(console.error)})
  //translating the page in place (js/page-translate.js)
  showPageHosts()
  $("#page-translate-on").change(function() {
    updateSettings({pageTranslateOff: $(this).val() == "false"}).then(showConfirmation).catch(console.error)
  })
  $("#reset-page-hosts").click(function() {
    updateSettings({pageTranslateHosts: {}}).then(showPageHosts).then(showConfirmation).catch(console.error)
  })
  $("#reset-names").click(function() {
    // second click confirms (no dialogs: they are not shown everywhere an options page can open)
    var btn = $(this)
    if (!btn.data("armed")) {
      btn.data("armed", true).text("Bấm lần nữa để xoá hết")
      setTimeout(function() {btn.data("armed", false).text("Xoá hết tên đã sửa")}, 4000)
      return
    }
    btn.data("armed", false).text("Xoá hết tên đã sửa")
    updateSettings({nameRules: []}).then(function() {
      $("#reset-names-done").text(" Đã xóa ✓")
      if (!$("#names-editor").prop("hidden")) renderNames()
    })
  })
  $("#edit-names").click(function() {
    var editor = $("#names-editor")
    editor.prop("hidden", !editor.prop("hidden"))
    if (!editor.prop("hidden")) renderNames()
  })

  //buttons
  $("#test-voice").click(() => voiceTestSubject.next())

  $("#reset").click(function() {
    clearSettings().then(function() {
      location.reload();
    })
  });


  //hot key
  $("#hotkeys-link").click(function() {
    createTabAndClosePopup(getHotkeySettingsUrl())
  });
})



function populateVoices(allVoices, settings, acceptLangs) {
  $("#voices").empty()
  $("<option>")
    .val("")
    .text("Auto select")
    .appendTo("#voices")

  //get voices filtered by selected languages
  var selectedLangs = immediate(() => {
    if (settings.languages) return settings.languages.split(',')
    if (settings.languages == '') return null
    const accept = new Set(acceptLangs.map(x => parseLocaleCode(x).language))
    const langs = Object.keys(groupVoicesByLang(allVoices)).filter(x => accept.has(x))
    return langs.length ? langs : null
  })
  var voices = !selectedLangs ? allVoices : allVoices.filter(
    function(voice) {
      return !voice.lang || selectedLangs.includes(parseLocaleCode(voice.lang).language)
          || isPiperVoice(voice)
          || isSupertonicVoice(voice)
          || isPocketTtsVoice(voice)
          || isNghiTtsVoice(voice)
          || isOpenai(voice)
    });

  //group by standard/premium
  var groups = Object.assign({
      experimental: [],
      offline: [],
      premium: [],
      standard: [],
      googlecloud: [],
    },
    voices.groupBy(function(voice) {
      if (isGoogleWavenet(voice)) return "googlecloud"
      if (isPiperVoice(voice) || isSupertonicVoice(voice) || isPocketTtsVoice(voice) || isNghiTtsVoice(voice)) return "experimental"
      if (isOfflineVoice(voice)) return "offline"
      if (isPremiumVoice(voice)) return "premium";
      else return "standard";
    }))
  for (var name in groups) groups[name].sort(voiceSorter);

  //create the offline optgroup
  const offline = $("<optgroup>")
    .attr("label", brapi.i18n.getMessage("options_voicegroup_offline"))
    .appendTo($("#voices"))
  for (const voice of groups.offline) {
    $("<option>")
      .val(voice.voiceName)
      .text(voice.voiceName)
      .appendTo(offline)
  }

  //create experimental group
  $("<optgroup>").appendTo("#voices")
  const experimental = $("<optgroup>")
    .attr("label", brapi.i18n.getMessage("options_voicegroup_experimental"))
    .appendTo("#voices")
  for (const voice of groups.experimental) {
    $("<option>")
      .val(voice.voiceName)
      .text(voice.voiceName)
      .appendTo(experimental)
  }
  $("<option>")
    .val("@piper")
    .text(brapi.i18n.getMessage("options_enable_piper_voices"))
    .appendTo(experimental)
  $("<option>")
    .val("@supertonic")
    .text(brapi.i18n.getMessage("options_enable_supertonic_voices"))
    .appendTo(experimental)

  if (!selectedLangs || selectedLangs.includes('en')) {
    $("<option>")
      .val("@pockettts")
      .text(brapi.i18n.getMessage("options_enable_pockettts_voices") || "Install Pocket TTS voices...")
      .appendTo(experimental)
  }

  if (!selectedLangs || selectedLangs.includes('vi')) {
    $("<option>")
      .val("@nghitts")
      .text(brapi.i18n.getMessage("options_enable_nghitts_voices") || "Install NghiTTS voices...")
      .appendTo(experimental)
  }

  //create the standard optgroup
  $("<optgroup>").appendTo($("#voices"))
  var standard = $("<optgroup>")
    .attr("label", brapi.i18n.getMessage("options_voicegroup_standard"))
    .appendTo($("#voices"));
  groups.standard.forEach(function(voice) {
    $("<option>")
      .val(voice.voiceName)
      .text(voice.voiceName)
      .appendTo(standard);
  });

  //create the googlecloud optgroup
  if (groups.googlecloud.length) {
    $("<optgroup>").appendTo("#voices")
    const googlecloud = $("<optgroup>")
      .attr("label", brapi.i18n.getMessage("options_voicegroup_googlecloud"))
      .appendTo("#voices")
    for (const {voiceName} of groups.googlecloud)
      $("<option>").val(voiceName).text(voiceName).appendTo(googlecloud)
  }

  //create the premium optgroup
  if (groups.premium.length) {
    $("<optgroup>").appendTo($("#voices"));
    var premium = $("<optgroup>")
      .attr("label", brapi.i18n.getMessage("options_voicegroup_premium"))
      .appendTo($("#voices"));
    groups.premium.forEach(function(voice) {
      $("<option>")
        .val(voice.voiceName)
        .text(voice.voiceName)
        .appendTo(premium);
    });
  }
  getAuthToken()
    .then(function(token) {
      return token ? getAccountInfo(token) : null;
    })
    .then(function(account) {
      showAccountInfo(account);
      if (account && !account.balance) {
        premium.prev().remove();
        premium.remove();
      }
    })

  //create the additional optgroup
  $("<optgroup>").appendTo($("#voices"));
  var additional = $("<optgroup>")
    .attr("label", brapi.i18n.getMessage("options_voicegroup_additional"))
    .appendTo($("#voices"));
  $("<option>")
    .val("@languages")
    .text(brapi.i18n.getMessage("options_add_more_languages"))
    .appendTo(additional)
  $("<option>")
    .val("@custom")
    .text(brapi.i18n.getMessage("options_enable_custom_voices"))
    .appendTo(additional)
}

function voiceSorter(a, b) {
  function getWeight(voice) {
    var weight = 0
    //native voices should appear before non-natives in Standard group
    if (!isNativeVoice(voice)) weight += 10
    //ReadAloud Generic Voice should appear first among the non-natives
    if (!isReadAloudCloud(voice)) weight += 1
    //UseMyPhone should appear last in Offline group
    if (isUseMyPhone(voice)) weight += 1
    return weight
  }
  return getWeight(a)-getWeight(b) || a.voiceName.localeCompare(b.voiceName)
}



function saveSettings(delta) {
  bgPageInvoke("stop");
  return updateSettings(delta)
    .then(showConfirmation)
    .then(getSettings)
    .then(updateDependents)
}

function showConfirmation() {
  $(".green-check").finish().show().delay(500).fadeOut();
}

async function updateDependents(settings) {
  document.getElementById("voice-info-button").hidden = !(settings.voiceName && isGoogleWavenet(settings) && !await getSetting("gcpCreds"))
  document.getElementById("voice-info").hidden = true
  document.getElementById("voice-info-button").setAttribute("aria-expanded", "false")

  if (settings.voiceName && !isNativeVoice(settings) && !isGoogleWavenet(settings)) $(".pitch-visible").hide();
  else $(".pitch-visible").show();

  document.getElementById("rate-info-button").hidden = !((!settings.voiceName || isNativeVoice(settings)) && settings.rate > 2)
  document.getElementById("rate-warning").hidden = true
  document.getElementById("rate-info-button").setAttribute("aria-expanded", "false")
}

function handleError(err) {
  if (/^{/.test(err.message)) {
    var errInfo = JSON.parse(err.message);
    $("#status").html(formatError(errInfo)).show();
    $("#status a").click(function() {
      switch ($(this).attr("href")) {
        case "#sign-in":
          getBackgroundPage()
            .then(callMethod("getAuthToken", {interactive: true}))
            .then(function(token) {
              if (token) {
                $("#test-voice").click();
                getAccountInfo(token).then(showAccountInfo);
              }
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
              $("#test-voice").click();
            })
          break;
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

function showAccountInfo(account) {
  if (account) {
    $("#account-email").text(account.email);
    $("#account-info").show();
  }
  else {
    $("#account-info").hide();
  }
}

function createTabAndClosePopup(url) {
  brapi.tabs.create({url})
    .then(() => {
      if (queryString.isPopup) window.close()
    })
    .catch(handleError)
}



function createSlider(elem, defaultValue, onChange, onSlideChange) {
  var min = $(elem).data("min") || 0;
  var max = $(elem).data("max") || 1;
  var step = 1 / ($(elem).data("steps") || 20);
  var $bg = $(elem).empty().toggleClass("slider", true);
  var $bar = $("<div class='bar'>").appendTo(elem);
  var $track = $("<div class='track'>").appendTo(elem);
  var $knob = $("<div class='knob'>").appendTo($track);
  setPosition((defaultValue-min) / (max-min));

  $bg.click(function(e) {
    var pos = calcPosition(e);
    setPosition(pos);
    onChange(min + pos*(max-min));
  })
  $knob.click(function() {
    return false;
  })
  $knob.on("mousedown touchstart", function() {
    onSlideStart(function(e) {
      var pos = calcPosition(e);
      setPosition(pos);
      if (onSlideChange) onSlideChange(min + pos*(max-min));
    },
    function(e) {
      var pos = calcPosition(e);
      setPosition(pos);
      onChange(min + pos*(max-min));
    })
    return false;
  })

  function setPosition(pos) {
    var percent = (100 * pos) + "%";
    $knob.css("left", percent);
    $bar.css("width", percent);
  }
  function calcPosition(e) {
    var rect = $track.get(0).getBoundingClientRect();
    var position = (e.clientX - rect.left) / rect.width;
    position = Math.min(1, Math.max(position, 0));
    return step * Math.round(position / step);
  }
}

function onSlideStart(onSlideMove, onSlideStop) {
  $(document).on("mousemove", onSlideMove);
  $(document).on("mouseup mouseleave", onStop);
  $(document).on("touchmove", onTouchMove);
  $(document).on("touchend touchcancel", onTouchEnd);

  function onTouchMove(e) {
    e.clientX = e.originalEvent.changedTouches[0].clientX;
    e.clientY = e.originalEvent.changedTouches[0].clientY;
    onSlideMove(e);
    return false;
  }
  function onTouchEnd(e) {
    e.clientX = e.originalEvent.changedTouches[0].clientX;
    e.clientY = e.originalEvent.changedTouches[0].clientY;
    onStop(e);
    return false;
  }
  function onStop(e) {
    $(document).off("mousemove", onSlideMove);
    $(document).off("mouseup mouseleave", onStop);
    $(document).off("touchmove", onTouchMove);
    $(document).off("touchend touchcancel", onTouchEnd);
    if (onSlideStop) onSlideStop(e);
    return false;
  }
}

function initSettingInfoPopup(buttonId, popupId, anchorId, labelKey) {
  const button = document.getElementById(buttonId)
  const popup = document.getElementById(popupId)
  const label = brapi.i18n.getMessage(labelKey)
  button.setAttribute("aria-label", label)
  button.title = label
  const close = () => {
    popup.hidden = true
    button.setAttribute("aria-expanded", "false")
  }
  const position = () => {
    if (popup.hidden) return
    // A fixed, viewport-bounded overlay must not affect extension auto-sizing.
    const anchorElement = document.getElementById(anchorId)
    const anchor = (anchorElement.getClientRects().length ? anchorElement : button).getBoundingClientRect()
    const width = Math.min(320, window.innerWidth - 32)
    popup.style.width = `${width}px`
    popup.style.left = `${Math.max(16, Math.min(anchor.right - width, window.innerWidth - width - 16))}px`
    popup.style.top = "16px"
    const height = popup.getBoundingClientRect().height
    popup.style.top = `${Math.max(16, Math.min(anchor.bottom + 8, window.innerHeight - height - 16))}px`
  }
  button.addEventListener("click", () => {
    if (!popup.hidden) return close()
    popup.hidden = false
    position()
    button.setAttribute("aria-expanded", "true")
  })
  document.addEventListener("click", event => {
    if (!button.contains(event.target) && !popup.contains(event.target)) close()
  })
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && !popup.hidden) {
      close()
      button.focus()
      event.preventDefault()
    }
  })
  document.addEventListener("focusin", event => {
    if (!button.contains(event.target) && !popup.contains(event.target)) close()
  })
  // Firefox can resize the toolbar panel after an overlay opens.
  // Keep the help visible and reposition it inside the new viewport.
  window.addEventListener("resize", position)
  window.addEventListener("scroll", position)
  document.getElementById("voices").addEventListener("change", close)
}


//the sites set to "Luôn dịch" or "Không hỏi" on the page-translate bar
function showPageHosts() {
  return getSettings(["pageTranslateOff", "pageTranslateHosts"]).then(function(settings) {
    $("#page-translate-on").val(settings.pageTranslateOff ? "false" : "true")
    var hosts = settings.pageTranslateHosts || {}
    var always = Object.keys(hosts).filter(function(h) {return hosts[h] == "always"})
    var never = Object.keys(hosts).filter(function(h) {return hosts[h] == "never"})
    var parts = []
    if (always.length) parts.push("Luôn tự dịch: " + always.join(", "))
    if (never.length) parts.push("Không hỏi: " + never.join(", "))
    $("#page-translate-hosts").text(parts.join(" · "))
    $("#reset-page-hosts").prop("hidden", !parts.length)
  })
}

//names replaced by hand while reading (js/user-names.js, storage "nameRules")
function renderNames() {
  getSettings(["nameRules"]).then(function(settings) {
    var list = settings.nameRules || []
    var body = $("#names-rows").empty()
    $("#names-empty").toggle(!list.length)
    $("#names-table").toggle(list.length > 0)
    list.forEach(function(rule) {
      var tr = $("<tr>").appendTo(body)
      var from = $("<input type='text' spellcheck='false' class='form-control'>").val(rule.from)
      var to = $("<input type='text' spellcheck='false' class='form-control'>").val(rule.to)
      var del = $("<button type='button' class='btn btn-sm btn-light' title='Xóa'>&times;</button>")
      $("<td>").append(from).appendTo(tr)
      $("<td>").append(to).appendTo(tr)
      $("<td>").append(del).appendTo(tr)
      // rules are found by their current "from"; edits keep the row's position
      function save(change) {
        return getSettings(["nameRules"]).then(function(fresh) {
          var rules = fresh.nameRules || []
          var i = rules.findIndex(function(r) {return r.from == rule.from && r.to == rule.to})
          if (i < 0) return
          change(rules, i)
          return updateSettings({nameRules: rules}).then(showConfirmation)
        })
      }
      from.add(to).on("change", function() {
        var f = from.val().trim(), t = to.val().trim()
        if (!f || !t) return
        save(function(rules, i) {rules[i] = {from: f, to: t}}).then(function() {rule = {from: f, to: t}})
      })
      del.on("click", function() {
        save(function(rules, i) {rules.splice(i, 1)})
        tr.remove()
      })
    })
  })
}
