const test = require('node:test')
const assert = require('node:assert')

function setup() {
  const store = {}
  global.brapi = {storage: {local: {
    get: async keys => { const r = {}; [].concat(keys).forEach(k => { if (k in store) r[k] = JSON.parse(JSON.stringify(store[k])) }); return r },
    set: async items => { Object.assign(store, JSON.parse(JSON.stringify(items))) },
    remove: async keys => { [].concat(keys).forEach(k => delete store[k]) },
  }}}
  delete require.cache[require.resolve('../js/page-store.js')]
  return {store, P: require('../js/page-store.js')}
}

test('page store keeps translation per page and fingerprint, position, and clears one page only', async () => {
  const {store, P} = setup()
  const a = 'https://site.test/book/1.html#top', b = 'https://site.test/book/2.html'
  const h = P.hash(['原文'], 'vi')
  await P.saveTranslation(a, 0, h, ['Bản dịch'])
  await P.savePosition(a, 0, 7)
  await P.savePosition(b, 0, 3)
  assert.deepEqual(await P.getTranslation('https://site.test/book/1.html', 0, h), ['Bản dịch'])
  assert.equal(await P.getTranslation(a, 0, P.hash(['原文 đổi'], 'vi')), null)
  assert.equal(await P.getTranslation(a, 1, h), null)
  assert.deepEqual((await P.get(a)).pos, {page: 0, index: 7})
  assert.equal(await P.remove(a), true)
  assert.equal(await P.get(a), null)
  assert.deepEqual((await P.get(b)).pos, {page: 0, index: 3})
  assert.deepEqual(store.pageStoreKeys, ['page:https://site.test/book/2.html'])
})

test('page store ignores non-page sources', async () => {
  const {P} = setup()
  assert.equal(P.keyOf('text-selection:(12)abc'), null)
  await P.savePosition('text-selection:(12)abc', 0, 1)
  assert.equal(await P.get('text-selection:(12)abc'), null)
})
