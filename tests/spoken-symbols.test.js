const assert = require('node:assert/strict');
const {test} = require('node:test');
const {readFileSync} = require('node:fs');
const vm = require('node:vm');

const source = readFileSync(require.resolve('../js/speech.js'), 'utf8');
const strip = vm.runInNewContext(source.slice(source.indexOf('function stripSpokenSymbols')) + '; stripSpokenSymbols');
const spoken = text => strip(text).replace(/\s+/g, ' ').replace(/ ([,，])/g, '$1').trim();

test('symbols that voices read by name are removed', () => {
  assert.equal(spoken('“Đi thôi~” Tuấn nói.'), 'Đi thôi, Tuấn nói.');
  assert.equal(spoken('Hắn cười ～ "được."'), 'Hắn cười, được.');
  assert.equal(spoken('《Thanh Vân Kiếm》 【quyển 1】 *bí mật*'), 'Thanh Vân Kiếm, quyển 1, bí mật');
});

test('ellipses become a pause', () => {
  assert.equal(spoken('Ừ... được rồi…'), 'Ừ, được rồi,');
  assert.equal(spoken('Hắn……'), 'Hắn,');
});

test('apostrophes inside words stay, quote marks go', () => {
  assert.equal(spoken("Don't say 'hello' to me's friend"), "Don't say, hello, to me's friend");
});

test('every other special character is removed', () => {
  assert.equal(spoken('Hắn ★ cười @@ & $ + = ~ ♥ 😀 → •'), 'Hắn cười');
  assert.equal(spoken('Tuấn — Linh -- và (cả) Nam'), 'Tuấn, Linh, và, cả, Nam');
});

test('numbers, percents, hyphenated words and sentence punctuation stay', () => {
  assert.equal(spoken('Lúc 10:30, giá 3.5 triệu, giảm 20%, ngày 1/2, tầng 5-7, Wi-Fi!'), 'Lúc 10:30, giá 3.5 triệu, giảm 20%, ngày 1/2, tầng 5-7, Wi-Fi!');
  assert.equal(spoken('他说：“好。”你呢？'), '他说： 好。 你呢？');
});

test('quotes and brackets pause only where no punctuation already does', () => {
  assert.equal(spoken('“Được.” Linh nói.'), 'Được. Linh nói.');
  assert.equal(spoken('Tuấn hét “Chạy đi” rồi quay lưng.'), 'Tuấn hét, Chạy đi, rồi quay lưng.');
  assert.equal(spoken('Hắn nói: “Thôi!” rồi đi.'), 'Hắn nói: Thôi! rồi đi.');
  assert.equal(spoken('“Ừ~”'), 'Ừ,');
});

test('length is kept so sentence offsets still match the shown text', () => {
  for (const text of ['“Đi~” ... được…', "it's 'x'", '《a》【b】', 'plain text.', 'a 😀 b — c', '★♥→']) {
    assert.equal(strip(text).length, text.length, text);
  }
});
