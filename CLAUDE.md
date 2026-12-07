# read-aloud-translate — knowledge

Fork của extension **Read Aloud** (Hai Phan / ken107, MIT), bản **Firefox Manifest V2**, thêm tính năng
**dịch trước khi đọc** và **tự đổi tên nhân vật Trung → tên Việt** (dùng để nghe truyện Trung dịch).

- Remote: `git@github.com:termi123/read-aloud-translate.git` (SSH, tài khoản termi123)
- Nhánh:
  - `main`: bản gốc upstream (nhánh firefox), dừng ở `8053a39` (26/10/2026). Không có code riêng.
  - `translate`: **toàn bộ phần tự làm**, 2 commit trên `main` (19/11/2026). Muốn sửa tính năng dịch thì `git checkout translate`.
- Không có bước build. Load thẳng thư mục làm extension tạm (Firefox: `about:debugging` → Load Temporary Add-on → `manifest.json`).
- `npm test` = `node --test tests/*.test.js` (Node 22, không có dependency). main: 164 pass; translate: 172 pass.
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

**Luồng:** `Doc.read(texts)` (document.js) → `maybeTranslate(texts)` → `translator.translateTexts(texts, settings)`.
Lỗi dịch → đọc bản gốc. Dịch xong gán `info.translatedTo`, ép `detectedLang` và ngôn ngữ chọn voice = ngôn ngữ đích.

File mới (nạp trước `document.js`, theo thứ tự): `pinyin-names.js` → `name-detector.js` → `zh-names.js` → `auto-names.js` → `translate.js`.

- `js/translate.js` — `translator`:
  - Engine `gtx` (mặc định): POST `translate.googleapis.com/translate_a/single?client=gtx`, nối đoạn bằng `\n` rồi tách lại; lệch số dòng → dịch từng đoạn. Chunk 1800 ký tự, 3 request song song, retry 3 lần, cache theo `engine|sl>tl:text`.
  - Engine `html` (thử nghiệm): `translate-pa.googleapis.com/v1/translateHtml`, gửi `<a i=N>` để có ngữ cảnh đoạn lân cận; API key lấy bằng regex từ file JS public của Google (URL `keySource` cố định — Google đổi bản build thì sẽ hỏng, khi đó tự fallback gtx).
  - Nếu Google báo text đã là ngôn ngữ đích thì giữ nguyên.
  - Tên nhân vật 2 lượt: (1) trước khi dịch, `AutoNames.applySource` thay tên chữ Hán trong bản gốc; (2) sau khi dịch, tìm tên pinyin còn sót (`enrichPinyin`, `merge`, `apply`).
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
