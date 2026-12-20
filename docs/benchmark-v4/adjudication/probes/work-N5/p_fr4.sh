cat > .probe-fr4.js <<'JS'
'use strict'
const zlib = require('node:zlib')
const crypto = require('node:crypto')
const decompress = require('./lib/interceptor/decompress')
const body = Buffer.concat([crypto.randomBytes(200000), Buffer.alloc(800000, 'a')])
const gz = zlib.gzipSync(body)
async function run (enc, data) {
  const ev = []
  let tPaused = false
  const tctl = {
    paused: false, aborted: false, reason: null, rawHeaders: [], rawTrailers: [],
    pause () { if (tPaused) ev.push('DOUBLE_PAUSE'); tPaused = true; ev.push('tpause') },
    resume () { if (!tPaused) ev.push('STRAY_RESUME'); tPaused = false; ev.push('tresume') },
    abort (r) { this.aborted = true; this.reason = r }
  }
  let got = []
  let done
  const fin = new Promise(r => { done = r })
  let n = 0
  const consumer = {
    onRequestStart () {},
    onResponseStart () {},
    onResponseData (c, chunk) {
      got.push(chunk); n++
      c.pause()
      setImmediate(() => c.resume())
    },
    onResponseEnd () { done('end') },
    onResponseError (c, e) { done('error ' + e.message) }
  }
  let h
  const dispatch = decompress()((opts, handler) => { h = handler; return true })
  dispatch({ method: 'GET', path: '/', origin: 'http://x' }, consumer)
  h.onRequestStart(tctl, {})
  h.onResponseStart(tctl, 200, { 'content-encoding': enc }, 'OK')
  h.onResponseData(tctl, data)
  h.onResponseEnd(tctl, {})
  const r = await fin
  const ok = Buffer.concat(got).equals(body)
  console.log(enc, r, 'bodyOk=' + ok, 'chunks=' + n, 'doublePause=' + ev.filter(x => x === 'DOUBLE_PAUSE').length, 'stray=' + ev.filter(x => x === 'STRAY_RESUME').length, 'tpause=' + ev.filter(x => x === 'tpause').length, 'tresume=' + ev.filter(x => x === 'tresume').length)
}
;(async () => {
  await run('gzip', gz)
  await run('deflate', zlib.deflateSync(body))
})()
JS
node .probe-fr4.js
rm -f .probe-fr4.js
