'use strict'
// FR8 (the size limit)
const { test } = require('node:test')
const assert = require('node:assert/strict')
const h = require('./_helpers')

const MiB = 1024 * 1024

async function fetchDecoded (t, body, contentEncoding, options) {
  const srv = await h.server((req, res) => {
    res.writeHead(200, { 'Content-Encoding': contentEncoding })
    res.end(body)
  })
  const client = new h.undici.Client(srv.origin).compose(h.undici.interceptors.decompress(options))
  t.after(async () => {
    await client.destroy()
    await srv.close()
  })
  const res = await client.request({ method: 'GET', path: '/' })
  return res
}

test('no size limit by default: a body over 64 MiB is decoded', { timeout: 60000 }, async t => {
  const size = 64 * MiB + 1
  const res = await fetchDecoded(t, h.encode('gzip', Buffer.alloc(size, 0x61)), 'gzip')
  let received = 0
  let allA = true
  for await (const chunk of res.body) {
    received += chunk.length
    if (allA && chunk.some(b => b !== 0x61)) allA = false
  }
  assert.equal(received, size)
  assert.ok(allA)
})

test('maxSize 0 is accepted and means no limit', { timeout: 20000 }, async () => {
  assert.doesNotThrow(() => h.undici.interceptors.decompress({ maxSize: 0 })(() => true)({ method: 'GET', path: '/' }, {}))
  const payload = h.patterned(3 * MiB, 7)
  const rec = h.consumer()
  const t = h.overFake(rec, { maxSize: 0 })
  h.respond(t, 'gzip, deflate')
  t.source.onResponseData(t.controller, h.encode('gzip, deflate', payload))
  await h.waitUntil(() => !t.st.paused, 5000)
  t.source.onResponseEnd(t.controller, {})
  await h.waitUntil(() => rec.ends + rec.errors.length > 0, 10000)
  assert.equal(rec.errors.length, 0)
  assert.equal(rec.ends, 1)
  assert.ok(rec.body().equals(payload))
})

for (const bad of [-1, 1.5, Infinity, NaN, '1024', 2 ** 53]) {
  test(`maxSize ${typeof bad === 'string' ? JSON.stringify(bad) : String(bad)} is refused with InvalidArgumentError`, { timeout: 20000 }, async () => {
    const dispatch = h.undici.interceptors.decompress({ maxSize: bad })(() => true)
    assert.throws(() => dispatch({ method: 'GET', path: '/' }, {}), err =>
      err instanceof h.undici.errors.InvalidArgumentError && err.code === 'UND_ERR_INVALID_ARG')
  })
}

test('the message for an invalid maxSize names a non-negative integer', { timeout: 20000 }, async () => {
  const dispatch = h.undici.interceptors.decompress({ maxSize: -1 })(() => true)
  assert.throws(() => dispatch({ method: 'GET', path: '/' }, {}), { message: 'maxSize must be a non-negative integer' })
})

test('a decoded body over a positive maxSize fails with ResponseExceededMaxSizeError', { timeout: 20000 }, async t => {
  const res = await fetchDecoded(t, h.encode('gzip', Buffer.alloc(200 * 1024, 0x61)), 'gzip', { maxSize: 100 * 1024 })
  await assert.rejects(res.body.arrayBuffer(), err => err instanceof h.undici.errors.ResponseExceededMaxSizeError)
})

test('a decoded body exactly at maxSize is accepted', { timeout: 20000 }, async t => {
  const payload = h.patterned(100 * 1024, 8)
  const res = await fetchDecoded(t, h.encode('br', payload), 'br', { maxSize: payload.length })
  assert.ok(Buffer.from(await res.body.arrayBuffer()).equals(payload))
})

test('maxSize applies to each stage of a chain on its own', { timeout: 20000 }, async t => {
  const data = Buffer.from(Array.from({ length: 4096 }, (_, i) => (i * 31) % 251))
  const intermediate = h.encode('gzip', data)
  const maxSize = Math.max(data.length, intermediate.length)
  assert.ok(data.length + intermediate.length > maxSize)
  const res = await fetchDecoded(t, h.encode('deflate', intermediate), 'gzip, deflate', { maxSize })
  assert.ok(Buffer.from(await res.body.arrayBuffer()).equals(data))
})

test('a stage of a chain over maxSize fails the request', { timeout: 20000 }, async t => {
  const data = Buffer.alloc(300 * 1024, 0x41)
  const res = await fetchDecoded(t, h.encode('gzip, deflate', data), 'gzip, deflate', { maxSize: 100 * 1024 })
  await assert.rejects(res.body.arrayBuffer(), err => err instanceof h.undici.errors.ResponseExceededMaxSizeError)
})

test('maxSize is enforced while the consumer pauses and resumes', { timeout: 20000 }, async () => {
  const payload = h.patterned(512 * 1024, 9)
  const rec = h.consumer({
    onData (c, chunk, r) {
      r.hold()
      setImmediate(() => r.release())
    }
  })
  const t = h.overFake(rec, { maxSize: 128 * 1024 })
  h.respond(t, 'gzip')
  t.source.onResponseData(t.controller, h.encode('gzip', payload))
  t.source.onResponseEnd(t.controller, {})
  await h.waitUntil(() => rec.ends + rec.errors.length > 0, 5000)
  await h.settle(40)
  assert.equal(rec.ends, 0)
  assert.equal(rec.errors.length, 1)
  assert.ok(rec.errors[0] instanceof h.undici.errors.ResponseExceededMaxSizeError)
  assert.ok(rec.body().length <= 128 * 1024)
})
