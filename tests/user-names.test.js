const test = require('node:test')
const assert = require('node:assert')
const U = require('../js/user-names.js')

test('rules replace whole words, ignore case and spacing, longest first', () => {
  const rules = U.add(U.add([], 'Bai', 'Bạch'), 'Bai Youxin', 'Linh')
  assert.deepEqual(U.apply(['Bai Youxin gặp bai  youxin và Bai. Baidu thì không.'], rules), ['Linh gặp Linh và Bạch. Baidu thì không.'])
})

test('replacement text is used as is ($ is not special)', () => {
  assert.deepEqual(U.apply(['Dũng đi.'], U.add([], 'Dũng', 'Linh$&')), ['Linh$& đi.'])
})

test('renaming again: same from replaces the rule, a rule that produced from follows it', () => {
  let r = U.add([], 'Bai Youxin', 'Linh')
  r = U.add(r, 'Linh', 'Hương')
  assert.deepEqual(U.apply(['Bai Youxin gặp Linh.'], r), ['Hương gặp Hương.'])
  r = U.add(r, 'bai youxin', 'Nhi')
  assert.deepEqual(r.filter(x => x.from.toLowerCase() == 'bai youxin').map(x => x.to), ['Nhi'])
  assert.deepEqual(U.apply(['Bai Youxin cười.'], r), ['Nhi cười.'])
})

test('old automatic name list: only names replaced by hand are kept', () => {
  const old = [
    {kind: 'zh', key: '萧炎', variants: ['萧炎'], vi: 'Dũng'},
    {key: 'sunguofu', variants: ['Sun Guofu'], vi: 'Hùng'},
    {kind: 'user', key: 'núi thanh vân', variants: ['núi Thanh Vân'], vi: 'núi Mây Xanh'},
  ]
  assert.deepEqual(U.fromOldNameMap(old, [{from: 'Ye Fan', to: 'Tuấn'}]), [{from: 'Ye Fan', to: 'Tuấn'}, {from: 'núi Thanh Vân', to: 'núi Mây Xanh'}])
})

test('no rules: texts come back unchanged', () => {
  const t = ['a']
  assert.equal(U.apply(t, []), t)
  assert.equal(U.apply(t, undefined), t)
})
