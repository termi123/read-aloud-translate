const assert = require('node:assert/strict');
const {test} = require('node:test');
const {readFileSync} = require('node:fs');
const vm = require('node:vm');

const source = readFileSync(require.resolve('../js/translate.js'), 'utf8');

// a fresh translator whose fetch is `handler(url, options)`; gtx replies echo the text with a "VI:" prefix
function makeTranslator(handler) {
  const context = {
    fetch: handler, AbortController, URLSearchParams, setTimeout, clearTimeout, setInterval, clearInterval,
    console: {log() {}, warn() {}, error() {}, debug() {}}, Promise, Date, Map, Object, Error, JSON, Math,
  };
  vm.runInNewContext(source + '; this.translator = translator', context);
  context.translator.setRequestTimeout(200);
  return context.translator;
}
const gtxReply = body => {
  const q = new URLSearchParams(body).get('q');
  return {ok: true, status: 200, json: async () => [[[q.split('\n').map(t => 'VI:' + t).join('\n')]], null, 'zh']};
};
const hang = (url, options) => new Promise((_, reject) => options.signal.addEventListener('abort', () => reject(new Error('aborted'))));
const htmlKeyJs = {ok: true, status: 200, text: async () => '"X-Goog-Api-Key":"' + 'k'.repeat(39) + '"'};
const htmlReply = body => {
  const html = JSON.parse(body)[0][0][0];
  const out = html.replace(/<a i=(\d+)>([^<]*)<\/a>/g, (m, i, t) => '<a i=' + i + '>HTML:' + t + '</a>');
  return {ok: true, status: 200, json: async () => [[out], ['zh']]};
};

test('a hanging request times out and the other engine translates instead', async () => {
  const tr = makeTranslator((url, options) => {
    if (url.includes('translate_a/single')) return hang(url, options);
    if (url.includes('translate_http')) return Promise.resolve(htmlKeyJs);
    return Promise.resolve(htmlReply(options.body));
  });
  const res = await tr.translateTexts(['你好', '再见'], {});
  assert.deepEqual(Array.from(res.texts), ['HTML:你好', 'HTML:再见']);
  assert.equal(res.failed, 0);
  assert.match(tr.getNote().text, /^Đã dịch/);
});

test('parts that still fail are read in the original and reported in one line', async () => {
  const long = '字'.repeat(1700);
  const tr = makeTranslator((url, options) => {
    if (url.includes('translate_a/single')) {
      const q = new URLSearchParams(options.body).get('q');
      return q.startsWith('坏') ? Promise.resolve({ok: false, status: 500}) : Promise.resolve(gtxReply(options.body));
    }
    return Promise.resolve({ok: false, status: 503, text: async () => ''});   // backup engine down too
  });
  const res = await tr.translateTexts([long, '坏' + long], {});
  assert.equal(res.texts[0], 'VI:' + long);
  assert.equal(res.texts[1], '坏' + long);
  assert.equal(res.failed, 1);
  assert.equal(res.total, 2);
  assert.ok(res.translated);
  assert.equal(tr.getNote().isError, true);
  assert.match(tr.getNote().text, /^Dịch lỗi 1\/2 phần \(gtx: máy chủ trả lỗi 500.*\): phần đó đọc bản gốc$/);
});

test('when everything fails the page is not marked translated', async () => {
  const tr = makeTranslator(() => Promise.reject(new TypeError('NetworkError')));
  const res = await tr.translateTexts(['你好'], {});
  assert.equal(res.translated, false);
  assert.deepEqual(Array.from(res.texts), ['你好']);
  assert.match(tr.getNote().text, /^Dịch lỗi \(gtx: lỗi mạng.*\): đọc bản gốc$/);
});

test('translating again sends only the parts that failed', async () => {
  const long = '字'.repeat(1700);
  let down = true, sent = [];
  const tr = makeTranslator((url, options) => {
    if (!url.includes('translate_a/single')) return Promise.resolve({ok: false, status: 503, text: async () => ''});
    const q = new URLSearchParams(options.body).get('q');
    sent.push(q.slice(0, 1));
    if (down && q.startsWith('坏')) return Promise.resolve({ok: false, status: 500});
    return Promise.resolve(gtxReply(options.body));
  });
  const first = await tr.translateTexts([long, '坏' + long], {});
  assert.equal(first.failed, 1);
  down = false; sent = [];
  const again = await tr.translateTexts([long, '坏' + long], {});
  assert.deepEqual(sent, ['坏']);
  assert.equal(again.failed, 0);
  assert.equal(again.texts[1], 'VI:坏' + long);
  assert.equal(tr.getNote().text.startsWith('Đã dịch 1 phần'), true);
});
