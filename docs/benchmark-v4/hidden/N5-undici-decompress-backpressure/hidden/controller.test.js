'use strict'
// FR5 (the consumer's controller) and FR6 (abort)
const { test } = require('node:test')
const assert = require('node:assert/strict')
const h = require('./_helpers')

const KiB = 1024

function allSame (rec, extra = []) {
  const all = [...rec.controllers.response, ...rec.controllers.data, ...rec.controllers.end, ...rec.controllers.error, ...extra]
  return all.length > 0 && all.every(c => c === rec.controllers.start)
}

test('one controller for the whole request: decoded response', { timeout: 20000 }, async () => {
  const payload = h.patterned(200 * KiB, 1)
  const rec = h.consumer()
  const t = h.overFake(rec)
  h.respond(t, 'gzip')
  t.source.onResponseData(t.controller, h.encode('gzip', payload))
  t.source.onResponseEnd(t.controller, {})
  await h.waitUntil(() => rec.ends + rec.errors.length > 0)
  assert.equal(rec.ends, 1)
  assert.ok(rec.controllers.start)
  assert.ok(allSame(rec))
})

test('one controller for the whole request: undecoded response', { timeout: 20000 }, async () => {
  const rec = h.consumer()
  const t = h.overFake(rec)
  h.respond(t, null)
  t.source.onResponseData(t.controller, Buffer.from('plain'))
  t.source.onResponseEnd(t.controller, {})
  await h.waitUntil(() => rec.ends + rec.errors.length > 0)
  assert.equal(rec.ends, 1)
  assert.equal(rec.body().toString(), 'plain')
  assert.ok(allSame(rec))
})

test('one controller for the whole request: decoding error', { timeout: 20000 }, async () => {
  const rec = h.consumer()
  const t = h.overFake(rec)
  h.respond(t, 'gzip')
  t.source.onResponseData(t.controller, Buffer.from('this is not gzip at all, not even close'))
  t.source.onResponseEnd(t.controller, {})
  await h.waitUntil(() => rec.ends + rec.errors.length > 0)
  await h.settle(20)
  assert.equal(rec.errors.length, 1)
  assert.equal(rec.ends, 0)
  assert.ok(allSame(rec))
})

test('pause and resume of an undecoded response reach the transport', { timeout: 20000 }, async () => {
  const rec = h.consumer({ onStart (c) { c.pause() } })
  const t = h.overFake(rec)
  h.respond(t, null)
  assert.equal(t.st.paused, true)
  assert.equal(rec.ctrl.paused, true)
  rec.ctrl.resume()
  assert.equal(t.st.paused, false)
  assert.equal(rec.ctrl.paused, false)
  t.source.onResponseData(t.controller, Buffer.from('abc'))
  t.source.onResponseEnd(t.controller, {})
  await h.waitUntil(() => rec.ends + rec.errors.length > 0)
  assert.equal(rec.ends, 1)
  assert.equal(rec.body().toString(), 'abc')
})

test('controller.paused follows the consumer on a decoded response', { timeout: 20000 }, async () => {
  const payload = h.patterned(300 * KiB, 2)
  const seen = []
  const rec = h.consumer({
    onData (c, chunk, r) {
      if (r.chunks.length === 1) {
        seen.push(c.paused)
        r.hold()
        seen.push(c.paused)
        setTimeout(() => { r.release(); seen.push(c.paused) }, 20)
      }
    }
  })
  const t = h.overFake(rec)
  h.respond(t, 'gzip')
  t.source.onResponseData(t.controller, h.encode('gzip', payload))
  t.source.onResponseEnd(t.controller, {})
  await h.waitUntil(() => rec.ends + rec.errors.length > 0)
  await h.waitUntil(() => seen.length === 3)
  assert.deepEqual(seen, [false, true, false])
  assert.equal(rec.ends, 1)
  assert.ok(rec.body().equals(payload))
})

test('raw headers: the consumer reads them without the encoding headers, and writes reach the transport', { timeout: 20000 }, async () => {
  const payload = h.patterned(10 * KiB, 3)
  let rawSeen
  const replacement = ['X-Replaced', '1']
  const rec = h.consumer({
    onStart (c) {
      rawSeen = c.rawHeaders && c.rawHeaders.map(String)
      c.rawHeaders = replacement
    }
  })
  const t = h.overFake(rec, undefined, {
    rawHeaders: ['Content-Type', 'text/plain', 'Content-Encoding', 'gzip', 'Content-Length', '123', 'X-Other', 'y']
  })
  t.source.onResponseStart(t.controller, 200, { 'content-type': 'text/plain', 'content-encoding': 'gzip', 'content-length': '123', 'x-other': 'y' }, 'OK')
  t.source.onResponseData(t.controller, h.encode('gzip', payload))
  t.source.onResponseEnd(t.controller, {})
  await h.waitUntil(() => rec.ends + rec.errors.length > 0)
  assert.deepEqual(rawSeen, ['Content-Type', 'text/plain', 'X-Other', 'y'])
  assert.strictEqual(t.controller.rawHeaders, replacement)
  assert.equal(rec.headers['content-encoding'], undefined)
  assert.equal(rec.headers['content-length'], undefined)
  assert.equal(rec.headers['x-other'], 'y')
  assert.ok(rec.body().equals(payload))
})

test('aborted and reason of the consumer controller', { timeout: 20000 }, async () => {
  const reason = new Error('stop here')
  let before
  const rec = h.consumer({
    onStart (c) {
      before = [c.aborted, c.reason]
      c.abort(reason)
    }
  })
  const t = h.overFake(rec, undefined, { forwardAbort: false })
  h.respond(t, 'gzip')
  await h.settle(20)
  assert.deepEqual(before, [false, null])
  assert.equal(rec.ctrl.aborted, true)
  assert.strictEqual(rec.ctrl.reason, reason)
  assert.equal(t.st.abortCalls, 1)
  assert.strictEqual(t.st.reason, reason)
})

for (const forwardAbort of [false, true]) {
  test(`an abort while decoded data is held back ends the request with one error (transport ${forwardAbort ? 'reports' : 'does not report'} the abort)`, { timeout: 20000 }, async () => {
    const payload = h.patterned(512 * KiB, 4)
    const reason = new Error('abort paused decompression')
    const rec = h.consumer({ onData (c, chunk, r) { if (r.chunks.length === 1) r.hold() } })
    const t = h.overFake(rec, undefined, { forwardAbort })
    h.respond(t, 'gzip')
    t.source.onResponseData(t.controller, h.encode('gzip', payload))
    t.source.onResponseEnd(t.controller, {})
    await h.waitUntil(() => rec.chunks.length >= 1)
    await h.settle(40)
    const dataBefore = rec.chunks.length
    rec.ctrl.abort(reason)
    await h.waitUntil(() => rec.errors.length > 0, 3000)
    await h.settle(60)
    assert.equal(rec.ends, 0, 'end after abort')
    assert.equal(rec.errors.length, 1)
    assert.strictEqual(rec.errors[0], reason)
    assert.strictEqual(rec.controllers.error[0], rec.controllers.start)
    assert.equal(rec.chunks.length, dataBefore, 'data after abort')
    assert.equal(rec.ctrl.aborted, true)
    assert.strictEqual(rec.ctrl.reason, reason)
  })
}

test('an abort while paused, before the input ended, delivers no more data and one error', { timeout: 20000 }, async () => {
  const payload = h.patterned(512 * KiB, 5)
  const reason = new Error('early abort')
  const rec = h.consumer({ onData (c, chunk, r) { if (r.chunks.length === 1) r.hold() } })
  const t = h.overFake(rec)
  h.respond(t, 'gzip')
  t.source.onResponseData(t.controller, h.encode('gzip', payload))
  await h.waitUntil(() => rec.chunks.length >= 1)
  rec.ctrl.abort(reason)
  await h.waitUntil(() => rec.errors.length > 0, 3000)
  const dataAfterError = rec.chunks.length
  await h.settle(60)
  assert.equal(rec.errors.length, 1)
  assert.strictEqual(rec.errors[0], reason)
  assert.equal(rec.ends, 0)
  assert.equal(rec.chunks.length, dataAfterError)
})

for (const enc of ['gzip', 'br, gzip']) {
  test(`a corrupt body gives one error and no end (${enc})`, { timeout: 20000 }, async () => {
    const good = h.encode(enc, h.patterned(64 * KiB, 6))
    const bad = Buffer.concat([good.subarray(0, 20), Buffer.alloc(200, 0xff), good.subarray(220)])
    const rec = h.consumer()
    const t = h.overFake(rec)
    h.respond(t, enc)
    t.source.onResponseData(t.controller, bad)
    t.source.onResponseEnd(t.controller, {})
    await h.waitUntil(() => rec.ends + rec.errors.length > 0)
    await h.settle(40)
    assert.equal(rec.errors.length, 1)
    assert.equal(rec.ends, 0)
  })
}
