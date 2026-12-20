'use strict'
// Compatibility: what the interceptor did before keeps working
const { test } = require('node:test')
const assert = require('node:assert/strict')
const h = require('./_helpers')

const payload = Buffer.from('compatibility of the decompress interceptor '.repeat(200))

async function call (t, handler, requestOpts = {}, options) {
  const srv = await h.server(handler)
  const client = new h.undici.Client(srv.origin).compose(h.undici.interceptors.decompress(options))
  t.after(async () => {
    await client.destroy()
    await srv.close()
  })
  return client.request({ method: 'GET', path: '/', ...requestOpts })
}

test('HEAD responses keep their encoding headers', { timeout: 20000 }, async t => {
  const body = h.encode('gzip', payload)
  const res = await call(t, (req, res) => {
    res.writeHead(200, { 'Content-Encoding': 'gzip', 'Content-Length': body.length })
    res.end()
  }, { method: 'HEAD' })
  assert.equal(res.headers['content-encoding'], 'gzip')
  assert.equal(res.headers['content-length'], String(body.length))
  assert.equal((await res.body.arrayBuffer()).byteLength, 0)
})

test('a 204 response passes through untouched', { timeout: 20000 }, async t => {
  const res = await call(t, (req, res) => {
    res.writeHead(204, { 'Content-Encoding': 'gzip' })
    res.end()
  })
  assert.equal(res.statusCode, 204)
  assert.equal(res.headers['content-encoding'], 'gzip')
  assert.equal((await res.body.arrayBuffer()).byteLength, 0)
})

test('error responses are not decoded by default', { timeout: 20000 }, async t => {
  const body = h.encode('gzip', payload)
  const res = await call(t, (req, res) => {
    res.writeHead(500, { 'Content-Encoding': 'gzip' })
    res.end(body)
  })
  assert.equal(res.statusCode, 500)
  assert.equal(res.headers['content-encoding'], 'gzip')
  assert.ok(Buffer.from(await res.body.arrayBuffer()).equals(body))
})

test('error responses are decoded with skipErrorResponses false', { timeout: 20000 }, async t => {
  const res = await call(t, (req, res) => {
    res.writeHead(503, { 'Content-Encoding': 'br' })
    res.end(h.encode('br', payload))
  }, {}, { skipErrorResponses: false })
  assert.equal(res.statusCode, 503)
  assert.equal(res.headers['content-encoding'], undefined)
  assert.ok(Buffer.from(await res.body.arrayBuffer()).equals(payload))
})

test('an unsupported encoding passes through untouched', { timeout: 20000 }, async t => {
  const body = Buffer.from('opaque body')
  const res = await call(t, (req, res) => {
    res.writeHead(200, { 'Content-Encoding': 'gzip, custom', 'Content-Length': body.length })
    res.end(body)
  })
  assert.equal(res.headers['content-encoding'], 'gzip, custom')
  assert.equal(res.headers['content-length'], String(body.length))
  assert.ok(Buffer.from(await res.body.arrayBuffer()).equals(body))
})

test('encoding names are matched without regard to case, and the encoding headers are removed', { timeout: 20000 }, async t => {
  const body = h.encode('gzip, zstd', payload)
  const res = await call(t, (req, res) => {
    res.writeHead(200, { 'Content-Encoding': 'GZip, ZSTD', 'Content-Length': body.length, 'X-Kept': 'yes' })
    res.end(body)
  })
  assert.equal(res.headers['content-encoding'], undefined)
  assert.equal(res.headers['content-length'], undefined)
  assert.equal(res.headers['x-kept'], 'yes')
  assert.ok(Buffer.from(await res.body.arrayBuffer()).equals(payload))
})

test('more than five encodings are refused', { timeout: 20000 }, async t => {
  const enc = 'gzip, gzip, gzip, gzip, gzip, gzip'
  const body = h.encode(enc, payload)
  let failed = null
  try {
    const res = await call(t, (req, res) => {
      res.writeHead(200, { 'Content-Encoding': enc })
      res.end(body)
    })
    await res.body.arrayBuffer()
  } catch (err) {
    failed = err
  }
  assert.ok(failed, 'the response was accepted')
  assert.match(String(failed.message), /content-encoding/i)
})

test('repeated Content-Encoding header lines are decoded as one list', { timeout: 20000 }, async t => {
  const body = h.encode('gzip, br', payload)
  const res = await call(t, (req, res) => {
    res.setHeader('Content-Encoding', ['gzip', 'br'])
    res.writeHead(200)
    res.end(body)
  })
  assert.ok(Buffer.from(await res.body.arrayBuffer()).equals(payload))
})

test('trailers of a decoded response are kept', { timeout: 20000 }, async t => {
  const body = h.encode('deflate', payload)
  const res = await call(t, (req, res) => {
    res.writeHead(200, { 'Content-Encoding': 'deflate', Trailer: 'X-Sum' })
    res.write(body)
    res.addTrailers({ 'X-Sum': 'abc' })
    res.end()
  })
  assert.ok(Buffer.from(await res.body.arrayBuffer()).equals(payload))
  assert.equal(res.trailers['x-sum'], 'abc')
})

test('fetch and request through a composed global-style agent both decode', { timeout: 20000 }, async t => {
  const body = h.encode('gzip', payload)
  const srv = await h.server((req, res) => {
    res.writeHead(200, { 'Content-Encoding': 'gzip' })
    res.end(body)
  })
  const agent = new h.undici.Agent().compose(h.undici.interceptors.decompress())
  t.after(async () => {
    await agent.destroy()
    await srv.close()
  })
  const r1 = await h.undici.request(srv.origin, { dispatcher: agent })
  assert.ok(Buffer.from(await r1.body.arrayBuffer()).equals(payload))
  const r2 = await h.undici.fetch(srv.origin, { dispatcher: agent })
  assert.equal(await r2.text(), payload.toString())
})
