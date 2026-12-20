'use strict'
// FR3 (the decoder's input is bounded) and FR4 (the two reasons to pause are independent)
const { test } = require('node:test')
const assert = require('node:assert/strict')
const h = require('./_helpers')

const KiB = 1024

for (const enc of ['gzip', 'br', 'zstd', 'gzip, deflate']) {
  test(`a large compressed chunk pauses the transport before the call returns, then resumes it once (${enc})`, { timeout: 20000 }, async () => {
    const payload = h.random(256 * KiB, 0x1234567 + enc.length)
    const body = h.encode(enc, payload)
    assert.ok(body.length > 64 * KiB)
    const rec = h.consumer()
    const t = h.overFake(rec)
    h.respond(t, enc)
    t.st.events.push('data-in')
    t.source.onResponseData(t.controller, body)
    assert.equal(t.st.paused, true, 'transport paused when the call returned')
    assert.equal(t.st.pauseCalls, 1)
    await h.waitUntil(() => t.st.resumeCalls > 0, 5000)
    assert.equal(t.st.resumeCalls, 1)
    assert.equal(t.st.paused, false)
    t.st.events.push('end-in')
    t.source.onResponseEnd(t.controller, {})
    await h.waitUntil(() => rec.ends + rec.errors.length > 0)
    assert.equal(rec.errors.length, 0)
    assert.equal(rec.ends, 1)
    assert.ok(rec.body().equals(payload))
    assert.deepEqual(t.st.events, ['data-in', 'pause', 'resume', 'end-in'])
  })
}

test('a transport that waits while paused delivers the whole body, and is paused on the way', { timeout: 20000 }, async () => {
  const payload = h.random(1024 * KiB, 77)
  const parts = h.pieces(h.encode('gzip', payload), 64 * KiB)
  const rec = h.consumer()
  const t = h.overFake(rec)
  h.respond(t, 'gzip')
  let i = 0
  let maxAhead = 0
  while (i < parts.length) {
    if (!t.st.paused) {
      t.source.onResponseData(t.controller, parts[i++])
      // the decoded bytes still owed to the consumer, in compressed input taken since
      maxAhead = Math.max(maxAhead, i * 64 * KiB - rec.body().length)
    } else {
      await h.waitUntil(() => !t.st.paused, 5000)
      if (t.st.paused) break
    }
  }
  assert.equal(i, parts.length, 'the transport stayed paused')
  t.source.onResponseEnd(t.controller, {})
  await h.waitUntil(() => rec.ends + rec.errors.length > 0)
  assert.equal(rec.errors.length, 0)
  assert.equal(rec.ends, 1)
  assert.ok(t.st.pauseCalls >= 1, 'never paused')
  assert.equal(t.st.pauseCalls, t.st.resumeCalls)
  assert.ok(rec.body().equals(payload))
})

for (const [enc, compose] of [['gzip', 'client'], ['br', 'agent']]) {
  test(`an unread response body stays bounded (${enc}, ${compose})`, { timeout: 30000 }, async t => {
    const payload = Buffer.alloc(2 * 1024 * KiB, 0x62)
    const body = h.encode(enc, payload)
    let finished
    const done = new Promise(resolve => { finished = resolve })
    const srv = await h.server((req, res) => {
      res.once('finish', finished)
      res.writeHead(200, { 'Content-Encoding': enc, 'Content-Length': body.length })
      res.end(body)
    })
    const dispatcher = compose === 'client'
      ? new h.undici.Client(srv.origin).compose(h.undici.interceptors.decompress())
      : new h.undici.Agent().compose(h.undici.interceptors.decompress())
    t.after(async () => {
      await dispatcher.destroy()
      await srv.close()
    })
    const res = compose === 'client'
      ? await dispatcher.request({ method: 'GET', path: '/', highWaterMark: 32 * KiB })
      : await h.undici.request(srv.origin, { dispatcher, highWaterMark: 32 * KiB })
    await done
    await h.waitUntil(() => res.body.readableLength >= res.body.readableHighWaterMark, 2000)
    await h.settle(100)
    const buffered = res.body.readableLength
    assert.ok(buffered <= 32 * KiB + 128 * KiB, `buffered ${buffered} bytes for a high-water mark of 32 KiB`)
    assert.ok(Buffer.from(await res.body.arrayBuffer()).equals(payload))
  })
}

test('a response read slowly through a real client arrives whole', { timeout: 30000 }, async t => {
  const payload = h.patterned(1024 * KiB, 9)
  const body = h.encode('gzip, br', payload)
  const srv = await h.server((req, res) => {
    res.writeHead(200, { 'Content-Encoding': 'gzip, br' })
    for (const p of h.pieces(body, 4 * KiB)) res.write(p)
    res.end()
  })
  const client = new h.undici.Client(srv.origin).compose(h.undici.interceptors.decompress())
  t.after(async () => {
    await client.destroy()
    await srv.close()
  })
  const res = await client.request({ method: 'GET', path: '/', highWaterMark: 16 * KiB })
  const got = []
  let n = 0
  for await (const chunk of res.body) {
    got.push(chunk)
    if (++n % 8 === 0) await h.sleep(2)
  }
  assert.ok(Buffer.concat(got).equals(payload))
})

test('a consumer resume does not resume the transport while the decoder input is still full', { timeout: 20000 }, async () => {
  const payload = h.random(256 * KiB, 0x7777)
  const rec = h.consumer({ onStart (c, r) { r.hold() } })
  const t = h.overFake(rec)
  h.respond(t, 'gzip')
  assert.equal(t.st.paused, true)
  assert.equal(t.st.pauseCalls, 1)
  t.source.onResponseData(t.controller, h.encode('gzip', payload))
  assert.equal(rec.chunks.length, 0)
  rec.release()
  assert.equal(t.st.paused, true, 'resumed by the consumer while the decoder input is full')
  assert.equal(t.st.resumeCalls, 0)
  await h.waitUntil(() => t.st.resumeCalls > 0, 5000)
  t.source.onResponseEnd(t.controller, {})
  await h.waitUntil(() => rec.ends + rec.errors.length > 0)
  assert.equal(t.st.pauseCalls, 1)
  assert.equal(t.st.resumeCalls, 1)
  assert.equal(rec.ends, 1)
  assert.ok(rec.body().equals(payload))
})

test('the transport stays paused while the consumer is paused, after the decoder has taken the input', { timeout: 20000 }, async () => {
  const payload = h.random(384 * KiB, 0x5151)
  const rec = h.consumer({ onStart (c, r) { r.hold() } })
  const t = h.overFake(rec)
  h.respond(t, 'gzip')
  t.source.onResponseData(t.controller, h.encode('gzip', payload))
  assert.equal(t.st.paused, true)
  await h.settle(300)
  assert.equal(t.st.paused, true, 'resumed while the consumer is paused')
  assert.equal(t.st.resumeCalls, 0)
  assert.equal(rec.chunks.length, 0)
  rec.release()
  await h.waitUntil(() => t.st.resumeCalls > 0, 5000)
  t.source.onResponseEnd(t.controller, {})
  await h.waitUntil(() => rec.ends + rec.errors.length > 0)
  assert.equal(t.st.pauseCalls, 1, 'one pause for the whole episode')
  assert.equal(t.st.resumeCalls, 1)
  assert.equal(rec.ends, 1)
  assert.ok(rec.body().equals(payload))
})

test('a consumer resume without a pause does not undo the input backpressure', { timeout: 20000 }, async () => {
  const payload = h.random(256 * KiB, 0x4242)
  const rec = h.consumer()
  const t = h.overFake(rec)
  h.respond(t, 'gzip')
  t.source.onResponseData(t.controller, h.encode('gzip', payload))
  assert.equal(t.st.paused, true)
  rec.ctrl.resume()
  assert.equal(t.st.paused, true, 'the transport was resumed by a consumer that never paused')
  assert.equal(t.st.resumeCalls, 0)
  await h.waitUntil(() => t.st.resumeCalls > 0, 5000)
  t.source.onResponseEnd(t.controller, {})
  await h.waitUntil(() => rec.ends + rec.errors.length > 0)
  assert.equal(rec.ends, 1)
  assert.ok(rec.body().equals(payload))
})

test('the transport is paused once however many times the consumer pauses', { timeout: 20000 }, async () => {
  const payload = h.patterned(256 * KiB, 8)
  const rec = h.consumer({
    onData (c, chunk, r) {
      if (r.chunks.length === 1) {
        r.held = true
        c.pause()
        c.pause()
        c.pause()
        setTimeout(() => { r.held = false; c.resume() }, 20)
      }
    }
  })
  const t = h.overFake(rec)
  h.respond(t, 'gzip')
  t.source.onResponseData(t.controller, h.encode('gzip', payload))
  await h.waitUntil(() => rec.chunks.length >= 1)
  assert.equal(t.st.pauseCalls, 1)
  await h.waitUntil(() => !t.st.paused, 5000)
  t.source.onResponseEnd(t.controller, {})
  await h.waitUntil(() => rec.ends + rec.errors.length > 0)
  assert.equal(t.st.pauseCalls, 1)
  assert.equal(t.st.resumeCalls, 1)
  assert.equal(rec.ends, 1)
  assert.ok(rec.body().equals(payload))
})
