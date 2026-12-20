'use strict'
// FR2 (completion waits for the consumer)
const { test } = require('node:test')
const assert = require('node:assert/strict')
const h = require('./_helpers')

for (const enc of ['gzip', 'gzip, deflate', 'br']) {
  test(`end waits while the consumer is paused after the only chunk (${enc})`, { timeout: 20000 }, async () => {
    const payload = Buffer.from('the only decoded chunk of this response')
    const trailers = { final: 'trailer' }
    const rec = h.consumer({ onData (c, chunk, r) { r.hold() } })
    const t = h.overFake(rec)
    h.respond(t, enc)
    t.source.onResponseData(t.controller, h.encode(enc, payload))
    t.source.onResponseEnd(t.controller, trailers)
    await h.waitUntil(() => rec.chunks.length >= 1)
    await h.settle(80)
    assert.equal(rec.ends, 0, 'end delivered while paused')
    assert.equal(rec.errors.length, 0)
    assert.equal(rec.chunks.length, 1)
    rec.release()
    await h.waitUntil(() => rec.ends + rec.errors.length > 0)
    assert.equal(rec.ends, 1)
    assert.equal(rec.errors.length, 0)
    assert.deepEqual(rec.trailers, trailers)
    assert.ok(rec.body().equals(payload))
  })
}

for (const enc of ['gzip', 'gzip, deflate']) {
  test(`an empty body paused before any data ends only after resume (${enc})`, { timeout: 20000 }, async () => {
    const rec = h.consumer({ onStart (c, r) { r.hold() } })
    const t = h.overFake(rec)
    h.respond(t, enc)
    t.source.onResponseData(t.controller, h.encode(enc, Buffer.alloc(0)))
    t.source.onResponseEnd(t.controller, {})
    await h.settle(80)
    assert.equal(rec.chunks.length, 0)
    assert.equal(rec.ends, 0, 'end delivered while paused')
    assert.equal(rec.errors.length, 0)
    rec.release()
    await h.waitUntil(() => rec.ends + rec.errors.length > 0)
    assert.equal(rec.ends, 1)
    assert.equal(rec.errors.length, 0)
    assert.equal(rec.body().length, 0)
  })
}

test('a deferred end carries the trailers and the raw trailers of the transport', { timeout: 20000 }, async () => {
  const payload = h.patterned(200 * 1024, 1)
  const trailers = { 'x-trailer': 'value' }
  let rawAtEnd
  const rec = h.consumer({
    onData (c, chunk, r) { if (r.chunks.length === 1) r.hold() },
    onEnd (c) { rawAtEnd = c.rawTrailers }
  })
  const t = h.overFake(rec)
  h.respond(t, 'gzip')
  t.source.onResponseData(t.controller, h.encode('gzip', payload))
  t.controller.rawTrailers = ['X-Trailer', 'value']
  t.source.onResponseEnd(t.controller, trailers)
  await h.waitUntil(() => rec.chunks.length >= 1)
  await h.settle(60)
  assert.equal(rec.ends, 0, 'end delivered while paused')
  rec.release()
  await h.waitUntil(() => rec.ends + rec.errors.length > 0)
  assert.equal(rec.ends, 1)
  assert.deepEqual(rec.trailers, trailers)
  assert.deepEqual(rawAtEnd, ['X-Trailer', 'value'])
  assert.ok(rec.body().equals(payload))
})

test('the end comes once, after the last chunk', { timeout: 20000 }, async () => {
  const payload = h.patterned(300 * 1024, 2)
  const trailers = { t: 'x' }
  const rec = h.consumer()
  const t = h.overFake(rec)
  h.respond(t, 'br')
  t.source.onResponseData(t.controller, h.encode('br', payload))
  t.source.onResponseEnd(t.controller, trailers)
  await h.waitUntil(() => rec.ends + rec.errors.length > 0)
  await h.settle(20)
  assert.equal(rec.ends, 1)
  assert.equal(rec.errors.length, 0)
  assert.deepEqual(rec.trailers, trailers)
  assert.equal(rec.order[rec.order.length - 1], 'end')
  assert.equal(rec.order.filter(x => x === 'end').length, 1)
  assert.ok(rec.body().equals(payload))
})

test('pause twice and resume twice: one end, the whole body', { timeout: 20000 }, async () => {
  const payload = h.patterned(400 * 1024, 4)
  const rec = h.consumer({
    onData (c, chunk, r) {
      if (r.chunks.length === 1) {
        r.held = true
        c.pause()
        c.pause()
        setTimeout(() => { r.held = false; c.resume(); c.resume() }, 30)
      }
    }
  })
  const t = h.overFake(rec)
  h.respond(t, 'gzip')
  t.source.onResponseData(t.controller, h.encode('gzip', payload))
  t.source.onResponseEnd(t.controller, {})
  await h.waitUntil(() => rec.ends + rec.errors.length > 0)
  await h.settle(20)
  assert.equal(rec.ends, 1)
  assert.equal(rec.errors.length, 0)
  assert.equal(rec.violations, 0)
  assert.ok(rec.body().equals(payload))
})

test('a consumer that pauses in the end callback does not lose the end', { timeout: 20000 }, async () => {
  const payload = h.patterned(64 * 1024, 6)
  const rec = h.consumer({ onEnd (c) { c.pause() } })
  const t = h.overFake(rec)
  h.respond(t, 'deflate')
  t.source.onResponseData(t.controller, h.encode('deflate', payload))
  t.source.onResponseEnd(t.controller, {})
  await h.waitUntil(() => rec.ends + rec.errors.length > 0)
  await h.settle(20)
  assert.equal(rec.ends, 1)
  assert.equal(rec.errors.length, 0)
  assert.ok(rec.body().equals(payload))
})
