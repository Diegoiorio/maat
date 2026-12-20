'use strict'
// FR7 (a pause survives a retry)
const { test } = require('node:test')
const assert = require('node:assert/strict')
const h = require('./_helpers')

// a base dispatch that records each attempt (one fake connection each)
function attemptsDispatch () {
  const attempts = []
  const dispatch = (opts, source) => {
    const t = h.makeTransportController()
    t.source = source
    attempts.push({ t, opts })
    source.onRequestStart(t.controller, {})
    return true
  }
  return { attempts, dispatch }
}

const immediateRetry = () => h.undici.interceptors.retry({
  maxRetries: 2,
  retry (_err, _ctx, callback) { callback(null) }
})

function reset () {
  const e = new Error('connection reset during the response')
  e.code = 'ECONNRESET'
  return e
}

// decompress over retry over fake connections: the consumer pauses on its first chunk, the first connection breaks
async function decodedRetry ({ resumeAfterRetry = true } = {}) {
  const payload = Buffer.alloc(512 * 1024, 0x65)
  const compressed = h.encode('gzip', payload)
  const split = compressed.length - 8
  const { attempts, dispatch } = attemptsDispatch()
  const rec = h.consumer({ onData (c, chunk, r) { if (r.chunks.length === 1) r.hold() } })
  const d = h.undici.interceptors.decompress()(immediateRetry()(dispatch))
  d({ method: 'GET', path: '/', origin: 'http://localhost' }, rec.handler)
  const first = attempts[0].t
  first.controller.rawHeaders = ['Content-Encoding', 'gzip', 'Content-Length', String(compressed.length)]
  first.source.onResponseStart(first.controller, 200, { 'content-encoding': 'gzip', 'content-length': String(compressed.length) }, 'OK')
  first.source.onResponseData(first.controller, compressed.subarray(0, split))
  await h.waitUntil(() => rec.chunks.length >= 1)
  await h.settle(20)
  const firstPaused = first.st.paused
  first.source.onResponseError(first.controller, reset())
  await h.waitUntil(() => attempts.length >= 2, 2000)
  const out = { payload, rec, attempts, firstPaused }
  if (attempts.length < 2) return out
  const second = attempts[1].t
  out.secondAtStart = { paused: second.st.paused, pauseCalls: second.st.pauseCalls, consumerPaused: rec.ctrl.paused }
  out.range = attempts[1].opts.headers && (attempts[1].opts.headers.range || attempts[1].opts.headers.Range)
  const rangeHeaders = { 'content-encoding': 'gzip', 'content-range': `bytes ${split}-${compressed.length - 1}/${compressed.length}`, 'content-length': String(compressed.length - split) }
  second.controller.rawHeaders = ['Content-Encoding', 'gzip', 'Content-Range', rangeHeaders['content-range'], 'Content-Length', rangeHeaders['content-length']]
  second.source.onResponseStart(second.controller, 206, rangeHeaders, 'Partial Content')
  if (resumeAfterRetry) {
    rec.release()
    out.afterResume = { paused: second.st.paused, resumeCalls: second.st.resumeCalls, consumerPaused: rec.ctrl.paused }
  }
  second.source.onResponseData(second.controller, compressed.subarray(split))
  second.source.onResponseEnd(second.controller, { retried: 'trailer' })
  if (!resumeAfterRetry) {
    await h.settle(40)
    rec.release()
  }
  await h.waitUntil(() => rec.ends + rec.errors.length > 0, 5000)
  return out
}

test('retry below decompress: the new connection starts paused when the consumer is paused', { timeout: 20000 }, async () => {
  const r = await decodedRetry()
  assert.equal(r.firstPaused, true)
  assert.equal(r.attempts.length, 2)
  assert.equal(r.secondAtStart.paused, true, 'the new connection is not paused')
  assert.equal(r.secondAtStart.pauseCalls, 1)
  assert.equal(r.secondAtStart.consumerPaused, true)
})

test('retry below decompress: the consumer resume resumes the new connection', { timeout: 20000 }, async () => {
  const r = await decodedRetry()
  assert.equal(r.attempts.length, 2)
  assert.equal(r.afterResume.paused, false)
  assert.equal(r.afterResume.resumeCalls, 1)
  assert.equal(r.afterResume.consumerPaused, false)
})

test('retry below decompress: the body is whole, with no byte lost or repeated', { timeout: 20000 }, async () => {
  const r = await decodedRetry()
  assert.equal(r.attempts.length, 2)
  assert.ok(/^bytes=\d+-/.test(r.range || ''), `range ${r.range}`)
  assert.equal(r.rec.errors.length, 0)
  assert.equal(r.rec.ends, 1)
  assert.ok(r.rec.body().equals(r.payload))
})

test('retry below decompress: data of the new connection waits for a paused consumer', { timeout: 20000 }, async () => {
  const r = await decodedRetry({ resumeAfterRetry: false })
  assert.equal(r.attempts.length, 2)
  assert.equal(r.rec.violations, 0, 'data delivered while paused')
  assert.equal(r.rec.ends, 1)
  assert.ok(r.rec.body().equals(r.payload))
})

// the retry interceptor alone, a plain body
async function plainRetry ({ pause }) {
  const payload = Buffer.from('0123456789abcdefghij')
  const { attempts, dispatch } = attemptsDispatch()
  const rec = h.consumer()
  const d = immediateRetry()(dispatch)
  d({ method: 'GET', path: '/', origin: 'http://localhost' }, rec.handler)
  const first = attempts[0].t
  first.source.onResponseStart(first.controller, 200, { 'content-length': String(payload.length) }, 'OK')
  first.source.onResponseData(first.controller, payload.subarray(0, 8))
  if (pause) rec.hold()
  first.source.onResponseError(first.controller, reset())
  await h.waitUntil(() => attempts.length >= 2, 2000)
  const out = { payload, rec, attempts }
  if (attempts.length < 2) return out
  const second = attempts[1].t
  out.second = second
  out.secondAtStart = { paused: second.st.paused, pauseCalls: second.st.pauseCalls, consumerPaused: rec.ctrl.paused }
  second.source.onResponseStart(second.controller, 206, { 'content-range': `bytes 8-${payload.length - 1}/${payload.length}`, 'content-length': String(payload.length - 8) }, 'Partial Content')
  if (pause) {
    rec.release()
    out.afterResume = { paused: second.st.paused, resumeCalls: second.st.resumeCalls, consumerPaused: rec.ctrl.paused }
  }
  second.source.onResponseData(second.controller, payload.subarray(8))
  second.source.onResponseEnd(second.controller, {})
  await h.waitUntil(() => rec.ends + rec.errors.length > 0, 3000)
  return out
}

test('retry alone: a pause carries over to the new connection', { timeout: 20000 }, async () => {
  const r = await plainRetry({ pause: true })
  assert.equal(r.attempts.length, 2)
  assert.equal(r.secondAtStart.paused, true, 'the new connection is not paused')
  assert.equal(r.secondAtStart.pauseCalls, 1)
  assert.equal(r.secondAtStart.consumerPaused, true)
})

test('retry alone: resume after the retry resumes the new connection and the body is whole', { timeout: 20000 }, async () => {
  const r = await plainRetry({ pause: true })
  assert.equal(r.attempts.length, 2)
  assert.equal(r.afterResume.paused, false)
  assert.equal(r.afterResume.consumerPaused, false)
  assert.equal(r.rec.ends, 1)
  assert.equal(r.rec.body().toString(), r.payload.toString())
})

test('retry alone: without a pause the new connection is not paused', { timeout: 20000 }, async () => {
  const r = await plainRetry({ pause: false })
  assert.equal(r.attempts.length, 2)
  assert.equal(r.secondAtStart.paused, false)
  assert.equal(r.second.st.pauseCalls, 0)
  assert.equal(r.secondAtStart.consumerPaused, false)
  assert.equal(r.rec.ends, 1)
  assert.equal(r.rec.body().toString(), r.payload.toString())
})
