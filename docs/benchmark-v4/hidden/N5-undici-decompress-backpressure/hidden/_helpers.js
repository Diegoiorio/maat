'use strict'
// Helpers of the hidden acceptance tests (N5). Public API only: the package entry point of the tree under test.
const zlib = require('node:zlib')
const { createServer } = require('node:http')
const { once } = require('node:events')
const undici = require('..')

const immediate = () => new Promise(resolve => setImmediate(resolve))
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

async function settle (ms = 60) {
  for (let i = 0; i < 20; i++) await immediate()
  await sleep(ms)
  for (let i = 0; i < 20; i++) await immediate()
}

// waits until cond() is true, at most maxMs; returns the last value of cond()
async function waitUntil (cond, maxMs = 4000) {
  const end = Date.now() + maxMs
  while (!cond()) {
    if (Date.now() > end) return cond()
    await immediate()
    if (!cond()) await sleep(1)
  }
  return true
}

function patterned (n, salt = 0) {
  const b = Buffer.allocUnsafe(n)
  for (let i = 0; i < n; i++) b[i] = (i * 7 + (i >> 9) * 13 + salt) & 0xff
  return b
}

function random (n, seed = 0x12345678) {
  const b = Buffer.allocUnsafe(n)
  let x = seed | 0
  for (let i = 0; i < n; i++) {
    x ^= x << 13
    x ^= x >>> 17
    x ^= x << 5
    b[i] = x & 0xff
  }
  return b
}

const coders = {
  gzip: zlib.gzipSync,
  'x-gzip': zlib.gzipSync,
  deflate: zlib.deflateSync,
  compress: zlib.deflateSync,
  'x-compress': zlib.deflateSync,
  br: zlib.brotliCompressSync,
  zstd: zlib.zstdCompressSync
}

// the body for a Content-Encoding list: the codings in the order they were applied
function encode (contentEncoding, payload) {
  let out = payload
  for (const e of contentEncoding.split(',').map(s => s.trim().toLowerCase()).filter(Boolean)) {
    out = coders[e](out)
  }
  return out
}

function pieces (buf, size) {
  const out = []
  for (let i = 0; i < buf.length; i += size) out.push(buf.subarray(i, i + size))
  if (out.length === 0) out.push(buf)
  return out
}

// A consumer handler that records what it sees. hooks: onStart(controller, rec), onData(controller, chunk, rec),
// onEnd, onError. rec.held is set by hold()/release(): data that arrives while held is a violation.
function consumer (hooks = {}) {
  const rec = {
    controllers: { start: null, response: [], data: [], end: [], error: [] },
    chunks: [],
    ends: 0,
    errors: [],
    trailers: undefined,
    held: false,
    violations: 0,
    order: [],
    ctrl: null
  }
  let endResolve
  rec.done = new Promise(resolve => { endResolve = resolve })
  rec.hold = () => { rec.held = true; rec.ctrl.pause() }
  rec.release = () => { rec.held = false; rec.ctrl.resume() }
  rec.body = () => Buffer.concat(rec.chunks)
  rec.handler = {
    onRequestStart (controller, context) {
      rec.ctrl = controller
      rec.controllers.start = controller
      if (hooks.onRequestStart) hooks.onRequestStart(controller, rec)
    },
    onResponseStart (controller, statusCode, headers, statusMessage) {
      rec.controllers.response.push(controller)
      rec.statusCode = statusCode
      rec.headers = headers
      rec.order.push('start')
      if (hooks.onStart) hooks.onStart(controller, rec)
    },
    onResponseData (controller, chunk) {
      rec.controllers.data.push(controller)
      if (rec.held) rec.violations++
      rec.chunks.push(Buffer.from(chunk))
      rec.order.push('data')
      if (hooks.onData) hooks.onData(controller, chunk, rec)
    },
    onResponseEnd (controller, trailers) {
      rec.controllers.end.push(controller)
      rec.ends++
      rec.trailers = trailers
      rec.order.push('end')
      if (hooks.onEnd) hooks.onEnd(controller, rec)
      endResolve()
    },
    onResponseError (controller, error) {
      rec.controllers.error.push(controller)
      rec.errors.push(error)
      rec.order.push('error')
      if (hooks.onError) hooks.onError(controller, error, rec)
      endResolve()
    }
  }
  return rec
}

// A transport below the interceptor: records pause and resume. Returns the handler the interceptor gave it.
function makeTransportController ({ rawHeaders = null, forwardAbort = true } = {}) {
  const st = { paused: false, aborted: false, reason: null, pauseCalls: 0, resumeCalls: 0, abortCalls: 0, events: [] }
  const t = {
    st,
    source: null,
    controller: {
      rawHeaders,
      rawTrailers: null,
      pause () { st.paused = true; st.pauseCalls++; st.events.push('pause') },
      resume () { st.paused = false; st.resumeCalls++; st.events.push('resume') },
      abort (reason) {
        st.abortCalls++
        if (st.aborted) return
        st.aborted = true
        st.reason = reason
        st.events.push('abort')
        if (forwardAbort && t.source) t.source.onResponseError(t.controller, reason)
      },
      get paused () { return st.paused },
      get aborted () { return st.aborted },
      get reason () { return st.reason }
    }
  }
  return t
}

// the decompress interceptor over a fake transport; the consumer's request is started
function overFake (rec, options, transportOpts) {
  const t = makeTransportController(transportOpts)
  const dispatch = undici.interceptors.decompress(options)((opts, handler) => {
    t.source = handler
    return true
  })
  dispatch({ method: 'GET', path: '/', origin: 'http://localhost' }, rec.handler)
  t.source.onRequestStart(t.controller, {})
  return t
}

// response helpers on a fake transport
function respond (t, contentEncoding, statusCode = 200) {
  const headers = contentEncoding ? { 'content-encoding': contentEncoding } : {}
  t.source.onResponseStart(t.controller, statusCode, headers, 'OK')
}

// a real HTTP server; handler(req, res). Returns { origin, close }
async function server (handler) {
  const s = createServer({ joinDuplicateHeaders: true }, handler)
  s.keepAliveTimeout = 1000
  s.listen(0, '127.0.0.1')
  await once(s, 'listening')
  return {
    origin: `http://127.0.0.1:${s.address().port}`,
    server: s,
    async close () {
      s.closeAllConnections?.()
      if (s.listening) {
        s.close()
        await once(s, 'close')
      }
    }
  }
}

module.exports = {
  undici,
  immediate,
  sleep,
  settle,
  waitUntil,
  patterned,
  random,
  encode,
  pieces,
  consumer,
  makeTransportController,
  overFake,
  respond,
  server
}
