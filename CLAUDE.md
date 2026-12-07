# read-aloud-translate — knowledge

Fork của extension **Read Aloud** (Hai Phan / ken107, MIT), bản **Firefox Manifest V2**, thêm tính năng
**dịch trước khi đọc** và **tự đổi tên nhân vật Trung → tên Việt** (dùng để nghe truyện Trung dịch).

- Remote: `git@github.com:termi123/read-aloud-translate.git` (SSH, tài khoản termi123)
- Nhánh:
  - `main`: bản gốc upstream (nhánh firefox), dừng ở `8053a39` (26/10/2026). Không có code riêng.
  - `translate`: **toàn bộ phần tự làm**, 2 commit trên `main` (19/11/2026). Muốn sửa tính năng dịch thì `git checkout translate`.
- Không có bước build. Load thẳng thư mục làm extension tạm (Firefox: `about:debugging` → Load Temporary Add-on → `manifest.json`).
- Phần thay tên nhân vật đã thử viết lại (07/12/2026) nhưng người dùng thấy tệ hơn → bỏ, giữ logic gốc. Bản đó nằm trong `git stash` "translate session 2026-12-07" và `~/Downloads/read-aloud-translate-backup-2026-12-07/`.
- `npm test` = `node --test tests/*.test.js` (Node 22, không có dependency). main: 164 pass; translate: 174 pass.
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

File mới (nạp trước `document.js`, theo thứ tự): `pinyin-names.js` → `name-detector.js` → `zh-names.js` → `auto-names.js` → `translate.js` → `page-store.js`.

- `js/translate.js` — `translator`:
  - Engine `gtx` (mặc định): POST `translate.googleapis.com/translate_a/single?client=gtx`, nối đoạn bằng `\n` rồi tách lại; lệch số dòng → chia đôi nhóm dịch lại song song. Chunk 1800 ký tự, đoạn dài hơn cắt theo câu (`splitLong`). Pool chung tối đa 4 request (`pooled`), `postGtx` thử lại 3 lần, cache LRU 3000 mục theo `engine|sl>tl:text`.
  - Google chặn gtx theo IP khi gọi quá nhiều (429, hoặc redirect sang `google.com/sorry` → `NetworkError` vì không có quyền host đó): `postGtx` dùng `redirect: "manual"`, thấy 429/403/redirect thì coi là bị chặn 10 phút (`gtxBlockedUntil`) và `translateGroup` tự dùng engine html (lỗi thì chia đôi nhóm thử lại).
  - Engine `html` (thử nghiệm): `translate-pa.googleapis.com/v1/translateHtml`, gửi `<a i=N>` để có ngữ cảnh đoạn lân cận; API key lấy bằng regex từ file JS public của Google (URL `keySource` cố định — Google đổi bản build thì sẽ hỏng, khi đó tự fallback gtx). Lấy key một lần cho mọi request đồng thời; html lỗi → dùng gtx 15 phút.
  - Nếu Google báo text đã là ngôn ngữ đích thì giữ nguyên.
  - Tên nhân vật 2 lượt: (1) trước khi dịch, `AutoNames.applySource` thay tên chữ Hán trong bản gốc; (2) sau khi dịch, tìm tên pinyin còn sót (`enrichPinyin`, `merge`, `apply`).
- **Sửa tên khi đọc (popup):** nút ✏️ (`#btnEdit`, hiện khi đang đọc/tạm dừng) bật chế độ sửa: tạm dừng đọc, bấm chữ không tua nữa; bôi đen 1–vài từ (bắt bằng `selectionchange` + `mouseup` của cả trang, chạy với chuột và tay cầm cảm ứng; menu đi theo vùng chọn đến khi người dùng sửa ô) → menu `#replace-menu` có 2 ô sửa được "Từ cần thay" (`#replace-from`) và "Thay bằng" (`#replace-to`); điện thoại không tự focus ô để bàn phím không làm mất vùng chọn → `bgPageInvoke("replaceWord", [from, to, index])` (events.js). Lưu bằng `AutoNames.addUserReplacement`: nếu `from` là tên Việt đã gán cho nhân vật (hoặc tên pinyin của nó) thì đổi `vi` của nhân vật đó (trang sau thay ngay từ bản Hán); không thì thêm entry `{kind: "user", key, variants: [from], vi: to, role: "tự sửa khi đọc"}`. `Doc.replaceWord` thay trong `pageTexts` (trang đang đọc, đã dịch), tạo `Speech` mới và `seek(index)` (index = span đầu vùng chọn). Trang sau: `translateTexts` gọi `AutoNames.applyUser` (khớp cả từ, không phân biệt hoa thường, dài trước) sau lượt 2. Entry `user` không đi qua `merge`/`apply` (luật họ đứng một mình). Hiện trong Options → "Sửa danh sách tên" như mọi entry.
- **Nhớ theo trang (`js/page-store.js`, `PageStore`, nạp trước `document.js`):** mỗi URL (bỏ `#…`, chỉ http/https/file) một key `page:<url>` trong storage.local = `{time, pos: {page, index}, tr: {<pageIndex>: {h, texts}}}`; danh sách key `pageStoreKeys`, giữ 200 URL gần nhất; ghi tuần tự (`serial`). `Doc.preparePage(texts, page)` lấy bản dịch đã lưu nếu dấu vân tay `h` (bản gốc + đích/nguồn/engine) khớp, áp lại `AutoNames.applyUser`, không gọi dịch; dịch mới thì lưu. Vị trí (`speech.getInfo().position.index`) lưu khi pause/stop/close và mỗi 3 giây; `Doc.play()` đọc `pos` để đọc tiếp (`Speech.startAt(index)`: engine offline đọc cả bài thì seek sau sự kiện `start`). Đọc hết bài → xoá `pos`. `replaceWord` cập nhật cả bản dịch đã lưu. Nút 🗑 `#btnClear` cạnh ✏️ (hiện khi đang đọc, hoặc khi dừng mà trang có dữ liệu — `hasPageMemory`) → `clearPageMemory` dừng đọc và xoá key của trang đó. URL lấy từ `tab.url`: cần quyền activeTab (bấm nút extension/menu/phím tắt), không có thì không lưu.
- `js/zh-names.js` — `ZhNames`: dò tên Hán trong bản gốc (họ đơn/kép + 1–2 chữ, lặp lại, có ngữ cảnh động từ/giới từ; `STOP` loại từ thường như 高兴, 马上); giới tính từ 他/她 và từ chỉ vai.
- `js/name-detector.js` — `NameDetector`: dò tên pinyin trong bản dịch tiếng Việt ("Sun Guofu"), đoán giới tính/vai từ chữ Việt xung quanh (`ROLES`, "cô gái tên…", "anh ấy"…); `lev1` = so khớp lệch 1 ký tự.
- `js/pinyin-names.js` — bảng pinyin → Hán Việt (`PINYIN_HV`, `PINYIN_COMPOUND_HV`, `pinyinToHanViet`) làm tên gợi ý khi không đoán được giới tính.
- `js/auto-names.js` — `AutoNames`: gán tên Việt theo giới tính, nữ `Linh, Hương, Nhi, Phương, Hải`, nam `Dũng, Hùng, Quý, Thuận, Tuấn` (hết danh sách → Hán Việt). Không bao giờ đổi tên của nhân vật đã nhớ. Họ trùng từ tiếng Việt (`NO_ALIAS`: ma, chi, nam, long…) không thay khi đứng một mình.
- Storage (`brapi.storage.local`): `translateEnabled`, `translateTarget` (mặc định `vi`), `translateSource` (`auto`), `translateEngine` (`gtx`|`html`), `nameReplace` (false = chỉ ghi nhận, không thay), `nameMap` (danh sách nhân vật `{key, surname, variants, vi, gender, role, kind, pinyin, aliases}` — giữ tên nhất quán giữa các chương).
- `options.html/js`: mục "Dịch trước khi đọc", chọn ngôn ngữ đích/nguồn, bộ dịch, bật/tắt đổi tên, "Quên nhân vật đã nhớ" (sang truyện mới), bảng sửa danh sách tên.
- `manifest.json`: version `1.83.2`, gecko id `read-aloud-translate@local.example`, thêm quyền `translate.googleapis.com`, `translate-pa.googleapis.com`.
- Test: `tests/name-detector.test.js`.

## Lưu ý khi sửa

- Nhánh `main` theo upstream; muốn cập nhật upstream thì thêm remote `https://github.com/Read-Aloud/read-aloud` (nhánh firefox) rồi rebase/merge `translate`.
- Code background là MV2 persistent page (Firefox); API dùng `brapi`/`browser`, không phải `chrome.*`.
- File `.min.js` (jquery, rxjs, peerjs) là vendor, không sửa.
