'use strict'
// FR1 (decoded output stops while the consumer is paused) and FR9 (nothing lost, nothing duplicated)
const { test } = require('node:test')
const assert = require('node:assert/strict')
const h = require('./_helpers')

const MiB = 1024 * 1024

// the consumer pauses on its first chunk; the whole input has arrived and ended
async function pausedOnFirstChunk (enc, pieceSize) {
  const payload = h.patterned(MiB, enc.length)
  const rec = h.consumer({
    onData (c, chunk, r) { if (r.chunks.length === 1) r.hold() }
  })
  const t = h.overFake(rec)
  h.respond(t, enc)
  for (const p of h.pieces(h.encode(enc, payload), pieceSize)) t.source.onResponseData(t.controller, p)
  t.source.onResponseEnd(t.controller, {})
  await h.waitUntil(() => rec.chunks.length >= 1)
  await h.settle(80)
  const whilePaused = { chunks: rec.chunks.length, ends: rec.ends, errors: rec.errors.length, violations: rec.violations }
  rec.release()
  await h.waitUntil(() => rec.ends + rec.errors.length > 0)
  return { payload, rec, whilePaused }
}

for (const [enc, piece] of [
  ['gzip', Infinity], ['deflate', Infinity], ['br', Infinity], ['zstd', Infinity],
  ['gzip, deflate', Infinity], ['deflate, br', Infinity],
  ['gzip', 1024], ['br', 1024], ['gzip, deflate', 1024]
]) {
  const how = piece === Infinity ? 'input in one piece' : 'input in 1 KiB pieces'
  test(`no decoded data reaches a paused consumer: ${enc}, ${how}`, { timeout: 20000 }, async () => {
    const { payload, rec, whilePaused } = await pausedOnFirstChunk(enc, piece === Infinity ? 1 << 30 : piece)
    assert.equal(whilePaused.chunks, 1, 'chunks delivered while paused')
    assert.equal(whilePaused.violations, 0)
    assert.equal(whilePaused.ends, 0, 'end delivered while paused')
    assert.equal(whilePaused.errors, 0)
    assert.equal(rec.errors.length, 0)
    assert.equal(rec.ends, 1)
    assert.ok(rec.body().equals(payload), 'body after resume')
  })
}

// repeated cycles: pause on every chunk, resume on the next turn of the event loop
for (const enc of ['gzip', 'br', 'zstd', 'gzip, br']) {
  test(`pause on every chunk, resume later: nothing arrives while paused (${enc})`, { timeout: 20000 }, async () => {
    const payload = h.patterned(512 * 1024, 3)
    let resumes = 0
    const rec = h.consumer({
      onData (c, chunk, r) {
        r.hold()
        setImmediate(() => { resumes++; r.release() })
      }
    })
    const t = h.overFake(rec)
    h.respond(t, enc)
    for (const p of h.pieces(h.encode(enc, payload), 4096)) t.source.onResponseData(t.controller, p)
    t.source.onResponseEnd(t.controller, { a: '1' })
    await h.waitUntil(() => rec.ends + rec.errors.length > 0, 15000)
    assert.equal(rec.violations, 0, 'chunks delivered while paused')
    assert.equal(rec.errors.length, 0)
    assert.equal(rec.ends, 1)
    assert.ok(rec.chunks.length > 4)
    assert.ok(rec.body().equals(payload))
  })
}

// pause and resume at once, inside the data callback
for (const enc of ['gzip', 'deflate, gzip']) {
  test(`pause and immediate resume inside the data callback keep the body whole (${enc})`, { timeout: 20000 }, async () => {
    const payload = h.patterned(768 * 1024, 5)
    const rec = h.consumer({
      onData (c) { c.pause(); c.resume() }
    })
    const t = h.overFake(rec)
    h.respond(t, enc)
    for (const p of h.pieces(h.encode(enc, payload), 2048)) t.source.onResponseData(t.controller, p)
    t.source.onResponseEnd(t.controller, {})
    await h.waitUntil(() => rec.ends + rec.errors.length > 0, 15000)
    assert.equal(rec.errors.length, 0)
    assert.equal(rec.ends, 1)
    assert.ok(rec.body().equals(payload))
  })
}

// integrity with no pause at all
for (const [enc, size, piece, kind] of [
  ['gzip', 256 * 1024, 1, 'patterned'],
  ['br', 256 * 1024, 7, 'patterned'],
  ['zstd', MiB, 4096, 'patterned'],
  ['gzip, deflate, gzip, br, zstd', 256 * 1024, 333, 'patterned'],
  ['x-gzip', 300 * 1024, 65536, 'random'],
  ['deflate', 512 * 1024, 65536, 'random']
]) {
  test(`every decoded byte arrives once and in order: ${enc}, ${kind}, pieces of ${piece}`, { timeout: 30000 }, async () => {
    const payload = kind === 'random' ? h.random(size, 99) : h.patterned(size, 11)
    const rec = h.consumer()
    const t = h.overFake(rec)
    h.respond(t, enc)
    for (const p of h.pieces(h.encode(enc, payload), piece)) t.source.onResponseData(t.controller, p)
    // a well-behaved transport waits while it is paused
    await h.waitUntil(() => !t.st.paused, 15000)
    t.source.onResponseEnd(t.controller, {})
    await h.waitUntil(() => rec.ends + rec.errors.length > 0, 15000)
    assert.equal(rec.errors.length, 0)
    assert.equal(rec.ends, 1)
    assert.ok(rec.body().equals(payload))
  })
}
