# read-aloud-translate — knowledge

Fork của extension **Read Aloud** (Hai Phan / ken107, MIT), bản **Firefox Manifest V2**, thêm tính năng
**dịch trước khi đọc** (mặc định bật) và **sửa tên nhân vật bằng tay khi đọc** (dùng để nghe truyện Trung dịch).

- Remote: `git@github.com:termi123/read-aloud-translate.git` (SSH, tài khoản termi123)
- Nhánh:
  - `main`: bản gốc upstream (nhánh firefox), dừng ở `8053a39` (26/10/2026). Không có code riêng.
  - `translate`: **toàn bộ phần tự làm**, 2 commit trên `main` (19/11/2026). Muốn sửa tính năng dịch thì `git checkout translate`.
- Không có bước build. Load thẳng thư mục làm extension tạm (Firefox: `about:debugging` → Load Temporary Add-on → `manifest.json`).
- Phần thay tên nhân vật đã thử viết lại (07/12/2026) nhưng người dùng thấy tệ hơn → bỏ, giữ logic gốc. Bản đó nằm trong `git stash` "translate session 2026-12-07" và `~/Downloads/read-aloud-translate-backup-2026-12-07/`.
- `npm test` = `node --test tests/*.test.js` (Node 22, không có dependency). main: 164 pass; translate: 171 pass.
- `npm run package -- --browser=firefox` → `build/read-aloud-firefox-<version>.zip` (tools/package.js; trên `main`/`translate` phải truyền `--browser` vì manifest có gecko settings).

## Kiến trúc (chung cho cả 2 nhánh)

Script thuần, biến global, không bundler/module. Thứ tự nạp do `manifest.json` → `background.scripts` quyết định
(file sau dùng global của file trước). Thêm file mới thì phải thêm vào danh sách đó đúng vị trí.

| File | Vai trò |
|---|---|
| `js/defaults.js` | config, `brapi` (= `browser`), `getSettings/updateSettings/clearSettings` (danh sách key mặc định — thêm setting mới phải thêm vào cả 2 hàm), danh sách voice, helper rxjs |
| `js/messaging.js` | RPC giữa background / content / popup / tab engine (`makeDispatcher`, `registerMessageListener`, `RpcPeer`) |
| `js/events.js` | background chính: `handlers` (API cho popup/content gọi), context menu, phím tắt, `playTab/playText/stop/pause/forward/rewind`, quản lý tab engine Piper/Supertonic/Pocket/NghiTTS (`engineHosts`) |
| `js/document.js` | `TabSource` (lấy text từ tab qua content script), `Doc` (đọc theo trang: `read(texts)` → preprocess → detectLanguage → chọn voice → tạo `Speech`) |
| `js/speech.js` | `Speech`: chia câu/chunk (`WordBreaker`, `CharBreaker`, punctuator theo ngôn ngữ), word replacements, phát lần lượt |
| `js/tts-engines.js` | Mọi engine TTS: WebSpeech, Premium, GoogleTranslate, Polly, Wavenet, IBM, Phone, OpenAI-compatible, Azure, Piper, Supertonic, Pocket, NghiTTS + cache audio FIFO |
| `js/google-translate.js` | Google Translate **TTS** (đọc bằng giọng Google), KHÔNG phải dịch văn bản |
| `js/content.js` + `js/content/*.js` | content script lấy text; mỗi site đặc biệt (Google Docs, Kindle, PDF, ChatGPT, AO3, webnovel…) một file |
| `js/reader*.js` | Reader mode (overlay highlight) |
| `js/piper.js`, `supertonic.js`, `pockettts.js`, `nghitts.js` | content script chạy trên `*.ttstool.com` — engine TTS offline chạy trong tab riêng |
| `popup.html/js`, `options.html/js`, `advanced-options.*`, `custom-voices.*` | UI |
| `_locales/` | 25 ngôn ngữ chuỗi UI |

## Nhánh `translate` — phần tự thêm

Commit `83b265b` "Read Aloud + Translate…" và `37a5dbd` (khai báo `data_collection_permissions: websiteContent` cho AMO).
Cũng xoá `docs/`, `page-scripts/`, script `sync-page-scripts` (không ship trong extension).

**Luồng:** `Doc.read(texts)` (document.js) → `preparePage(texts)` dịch CẢ trang một lượt → `translator.translateTexts(texts, settings)`. PDF: dịch trước trang kế (`prefetchNext`, `getTexts(i, true)` không lật trang) để có sẵn trong cache.
Lỗi dịch → đọc bản gốc. Dịch xong gán `info.translatedTo`, ép `detectedLang` và ngôn ngữ chọn voice = ngôn ngữ đích.

File mới (nạp trước `document.js`, theo thứ tự): `user-names.js` → `translate.js` → `page-store.js`.

- `js/translate.js` — `translator`:
  - Engine `gtx` (mặc định): POST `translate.googleapis.com/translate_a/single?client=gtx`, nối đoạn bằng `\n` rồi tách lại; lệch số dòng → chia đôi nhóm dịch lại song song. Chunk 1800 ký tự, đoạn dài hơn cắt theo câu (`splitLong`). Pool chung tối đa 4 request (`pooled`), `postGtx` thử lại 3 lần, cache LRU 3000 mục theo `engine|sl>tl:text`.
  - Google chặn gtx theo IP khi gọi quá nhiều (429, hoặc redirect sang `google.com/sorry` → `NetworkError` vì không có quyền host đó): `postGtx` dùng `redirect: "manual"`, thấy 429/403/redirect thì coi là bị chặn 10 phút (`gtxBlockedUntil`) và `translateGroup` tự dùng engine html (lỗi thì chia đôi nhóm thử lại).
  - Engine `html` (thử nghiệm): `translate-pa.googleapis.com/v1/translateHtml`, gửi `<a i=N>` để có ngữ cảnh đoạn lân cận; API key lấy bằng regex từ file JS public của Google (URL `keySource` cố định — Google đổi bản build thì sẽ hỏng, khi đó tự fallback gtx). Lấy key một lần cho mọi request đồng thời; html lỗi → dùng gtx 15 phút.
  - Nếu Google báo text đã là ngôn ngữ đích thì giữ nguyên.
  - Tự đổi tên nhân vật (đoán tên Hán/pinyin, gán tên Việt theo giới tính: `auto-names.js`, `zh-names.js`, `name-detector.js`, `pinyin-names.js`) đã **xoá hẳn** 08/12/2026 vì hay đoán sai và tốn request tra pinyin; code cũ còn trong git (commit 8589b90). Chỉ còn sửa tay.
  - Dịch mặc định **bật** (`translateEnabled !== false`).
  - Dịch mặc định **bật** (`translateEnabled !== false`).
- **Sửa tên khi đọc (popup):** nút ✏️ (`#btnEdit`, hiện khi đang đọc/tạm dừng) bật chế độ sửa: tạm dừng đọc, bấm chữ không tua nữa; bôi đen 1–vài từ (bắt bằng `selectionchange` + `mouseup` của cả trang, chạy với chuột và tay cầm cảm ứng; menu đi theo vùng chọn đến khi người dùng sửa ô) → menu `#replace-menu` có 2 ô sửa được "Từ cần thay" (`#replace-from`) và "Thay bằng" (`#replace-to`); điện thoại không tự focus ô để bàn phím không làm mất vùng chọn → `bgPageInvoke("replaceWord", [from, to, index])` (events.js) lưu `UserNames.add(nameRules, from, to)` vào storage `nameRules` = `[{from, to}]` (cùng `from` thì thay; quy tắc có `to` = `from` cũng đổi theo: Bai Youxin→Linh rồi Linh→Hương ⇒ Bai Youxin→Hương), rồi `Doc.replaceWord` thay trong `pageTexts`, tạo `Speech` mới và `startAt(index)`. `Doc.preparePage` áp `UserNames.apply` (khớp cả từ, không phân biệt hoa thường, dài trước) cho mọi trang — bản dịch mới, bản dịch đã lưu (PageStore giữ bản dịch gốc, chưa thay tên) hoặc khi tắt dịch. Options: "Sửa danh sách tên" (bảng 2 ô sửa được + xoá), "Xoá hết tên đã sửa" (bấm 2 lần). Chuyển dữ liệu một lần (cuối events.js): `nameMap` cũ → chỉ entry `kind: "user"` thành `nameRules`, cả list cất ở `nameMapOld`.
- **Nhớ theo trang (`js/page-store.js`, `PageStore`, nạp trước `document.js`):** mỗi URL (bỏ `#…`, chỉ http/https/file) 2 key trong storage.local: `page:<url>` = `{time, tr: {<pageIndex>: {h, texts}}}` (bản dịch, ghi 1 lần/trang) và `pos:<url>` = `{page, index, time}` (vài byte — tách riêng để lưu vị trí mỗi câu không ghi lại cả bản dịch; bản 8589b90 gộp chung nên mỗi câu đọc+ghi cả record); danh sách `pageStoreKeys` (cache trong bộ nhớ), giữ 200 URL gần nhất; ghi tuần tự (`serial`). `Doc.preparePage(texts, page)` lấy bản dịch đã lưu nếu dấu vân tay `h` (bản gốc + đích/nguồn/engine) khớp, không gọi dịch; dịch mới thì lưu. Vị trí (`speech.getInfo().position.index`) lưu khi pause/stop/close và mỗi câu/chunk mới (`Speech.onPosition`), bỏ qua nếu không đổi (`lastSaved`), không dùng timer; `Doc.play()` đọc `pos` để đọc tiếp (`Speech.startAt(index)`: engine offline đọc cả bài thì seek sau sự kiện `start`). Đọc hết bài → xoá `pos`.  Nút 🗑 `#btnClear` cạnh ✏️ (hiện khi đang đọc, hoặc khi dừng mà trang có dữ liệu — `hasPageMemory`) → `clearPageMemory` dừng đọc và xoá key của trang đó. URL lấy từ `tab.url`, không có (thiếu quyền activeTab, vd Firefox Android) thì lấy `location.href` content script gửi về (`info.url`); `Doc.getPageUrl()` dùng cho nút 🗑. Tên đã sửa thì khác: `nameRules` là danh sách chung cho mọi trang, không theo URL.
- Storage (`brapi.storage.local`): `translateEnabled`, `translateTarget` (mặc định `vi`), `translateSource` (`auto`), `translateEngine` (`gtx`|`html`), `nameRules` (tên sửa tay `[{from, to}]`), `nameMapOld` (danh sách tự đổi tên cũ, chỉ để tham khảo), `page:<url>`/`pos:<url>`/`pageStoreKeys` (PageStore).
- `options.html/js`: mục "Dịch trước khi đọc", chọn ngôn ngữ đích/nguồn, bộ dịch, bảng tên đã sửa (`renderNames`), "Xoá hết tên đã sửa".
- `manifest.json`: version `1.83.2`, gecko id `read-aloud-translate@local.example`, thêm quyền `translate.googleapis.com`, `translate-pa.googleapis.com`.
- Test: `tests/user-names.test.js`, `tests/page-store.test.js`.

## Hiệu năng (đo 08/12/2026, Firefox Mac; Android từng nóng + tự đóng tab khi bật dịch)

- Popup hỏi trạng thái mỗi 500 ms. `getSpeechInfo(knownTextsVersion)` không gửi lại `texts` (cả chương) khi popup đã có (`Speech.getInfo().textsVersion`); popup dừng hỏi khi `document.hidden`. Đo 30 giây: 410 KB → 10.7 KB.
- Mọi `storage.local.set` đều phát `storage.onChanged` (giá trị cũ + mới) tới mọi nơi đang nghe (background, popup, reader trong tab) → không ghi dữ liệu lớn theo nhịp đọc (xem PageStore).
- `UserNames.apply` biên dịch regex một lần cho mỗi trang.

## Lấy chữ từ trang (`js/content/html-doc.js`, logic Read Aloud gốc)

- Chọn khối chữ theo độ dài: khối ≥ 50 "ký tự", dưới 1000 thì hạ ngưỡng 3 + cắt đầu/cuối lệch. Bỏ link, nav/aside/footer, nút, `aria-hidden`, `float:right`, `position:fixed`.
- Sửa 14/12/2026: `textWeight()` tính chữ Hán/Nhật/Hàn = 3 ký tự (ngưỡng làm cho chữ cái Latin); `hasTextLines()` nhận khối có ≥ 5 dòng con, ≥ 60% dòng có chữ, tổng ≥ 500 (trang truyện viết mỗi câu một `<div>` từng bỏ sót câu thoại ngắn như “嗯。”). Đọc như multi-block (mỗi dòng một đoạn).
- Không có setting; trang tiếng Anh/ trang thử cũ cho kết quả giống hệt bản trước.

## Ký tự đặc biệt khi đọc (`stripSpokenSymbols`, cuối `js/speech.js`, 14/12/2026)

- Áp dụng trong `makePlayback` (chỉ bản đưa cho giọng đọc; popup giữ chữ gốc). Giữ chữ, số, khoảng trắng, `. , ! ? ; : %` + dấu câu CJK, và `' - / : .` nằm giữa chữ/số; còn lại thành khoảng trắng.
- `… ... — --` và ngoặc kép/ngoặc ngay sau một chữ thành dấu phẩy (ngừng ngắn). Giữ nguyên độ dài để offset câu của engine vẫn khớp. Test: `tests/spoken-symbols.test.js`.

## Dịch lỗi / chậm (15/12/2026)

- Mọi request dịch có hạn 15 giây (`fetchWithTimeout`, `REQUEST_TIMEOUT`). gtx lỗi (hết giờ, mạng, 5xx) → thử translateHtml; hết giờ thì không thử lại cùng bộ dịch.
- Lỗi theo từng phần: phần lỗi thử lại 1 lần sau khi các phần khác xong (chỉ khi có phần thành công); vẫn lỗi thì phần đó giữ bản gốc. Trang có phần lỗi KHÔNG lưu vào PageStore (lần sau dịch lại).
- Popup hiện 1 dòng `#translate-note` (`getTranslateNote` → `translator.getNote()`): đang dịch x/y, đã dịch trong n giây, hoặc lỗi. Trường là `isError`, KHÔNG đặt tên `error` (bgPageInvoke coi reply có `error` là lỗi).
- Nút "Thử lại" (`#btnRetryTranslate`, chỉ hiện khi lỗi) → `retryTranslation` → `Doc.retryTranslation()`: dịch lại `pageSource` (phần đã dịch lấy từ LRU cache, chỉ phần lỗi gửi request), thay Speech và đọc tiếp ở cùng tỉ lệ vị trí; dịch đủ thì lưu PageStore.
- Test: `tests/translate-fallback.test.js`.

## Dịch trực tiếp trên trang (kiểu TWP, 18/12/2026) — chức năng riêng, không đụng code đọc/dịch cũ

- `js/page-translate.js` (content script mọi trang http/https, `document_idle`): sau khi tải xong ~0.8 s, đoán ngôn ngữ (`i18n.detectLanguage` + tỉ lệ chữ Hán); khác `translateTarget` thì hiện thanh (shadow DOM đóng, thẻ `read-aloud-page-translate`, class `no-read-aloud` để không bị đọc): Dịch / Luôn dịch web này / Không hỏi web này / ×. Dịch = thay `nodeValue` từng text node (giữ khoảng trắng đầu/cuối), lô 3000 ký tự, 2 lô song song; "Bản gốc"/"Bản dịch" đổi qua lại; lỗi → "Thử lại" chỉ gửi phần chưa dịch. Chạy một lần, không MutationObserver.
- `js/page-translate-bg.js`: `registerMessageListener("pageTranslate")` gọi `translator.translateTexts` (cùng bộ dịch, timeout, dự phòng, cache); trả `untranslated` (chỉ số phần lỗi) và giữ nguyên dòng ghi chú dịch của popup.
- Tên: bản dịch trên trang áp `nameRules` (UserNames, chung với phần đọc). Trang đã dịch: bôi đen (≤60 ký tự) → nút "✏️ Đổi tên" → ô "Thay «X» bằng" → thay ngay trên trang + `addName` lưu vào `nameRules` (nếu đang đọc đúng trang đó thì gọi `activeDoc.replaceWord` để giọng đọc đổi luôn). Content script nạp thêm `js/user-names.js`.
- Lưu: `pageTranslateHosts = {host: "always"|"never"}`. Manifest thêm content script → khi cài/cập nhật Firefox hỏi quyền truy cập mọi trang.

## Lưu ý khi sửa

- Nhánh `main` theo upstream; muốn cập nhật upstream thì thêm remote `https://github.com/Read-Aloud/read-aloud` (nhánh firefox) rồi rebase/merge `translate`.
- Code background là MV2 persistent page (Firefox); API dùng `brapi`/`browser`, không phải `chrome.*`.
- File `.min.js` (jquery, rxjs, peerjs) là vendor, không sửa.
