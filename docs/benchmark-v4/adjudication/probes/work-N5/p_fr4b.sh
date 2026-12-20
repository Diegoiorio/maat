cat > .probe-fr4b.js <<'JS'
'use strict'
const zlib = require('node:zlib')
const crypto = require('node:crypto')
const decompress = require('./lib/interceptor/decompress')
const body = Buffer.concat([crypto.randomBytes(100000), Buffer.alloc(300000, 'a')])
function enc (name, b) {
  return name === 'gzip' ? zlib.gzipSync(b) : name === 'deflate' ? zlib.deflateSync(b) : name === 'br' ? zlib.brotliCompressSync(b) : zlib.deflateSync(zlib.gzipSync(b))
}
async function run (name, piece, mode) {
  const data = enc(name, body)
  const ev = []
  let tPaused = false
  let ended = false
  const tctl = {
    paused: false, aborted: false, reason: null, rawHeaders: [], rawTrailers: [],
    pause () { if (tPaused) ev.push('DOUBLE_PAUSE' + (ended ? '_afterEnd' : '')); tPaused = true; ev.push('tpause') },
    resume () { if (!tPaused) ev.push('STRAY_RESUME'); tPaused = false; ev.push('tresume') },
    abort (r) { this.aborted = true; this.reason = r }
  }
  const got = []
  let done
  const fin = new Promise(r => { done = r })
  let whilePaused = 0
  let cpaused = false
  const later = (f) => mode === 0 ? queueMicrotask(f) : mode === 1 ? setImmediate(f) : setTimeout(f, 1)
  const consumer = {
    onRequestStart () {},
    onResponseStart () {},
    onResponseData (c, chunk) {
      if (cpaused) whilePaused++
      got.push(chunk)
      if (Math.random() < 0.5) { c.pause(); cpaused = true; later(() => { cpaused = false; c.resume() }) }
    },
    onResponseEnd () { done('end') },
    onResponseError (c, e) { done('error ' + e.message) }
  }
  let h
  const dispatch = decompress()((opts, handler) => { h = handler; return true })
  dispatch({ method: 'GET', path: '/', origin: 'http://x' }, consumer)
  h.onRequestStart(tctl, {})
  h.onResponseStart(tctl, 200, { 'content-encoding': name === 'gd' ? 'gzip, deflate' : name }, 'OK')
  // transport honouring pause
  let off = 0
  await new Promise((resolve) => {
    const pump = () => {
      while (off < data.length && !tPaused) {
        h.onResponseData(tctl, data.subarray(off, off + piece)); off += piece
      }
      if (off >= data.length) { ended = true; h.onResponseEnd(tctl, {}); resolve(); return }
      setImmediate(pump)
    }
    pump()
  })
  const r = await Promise.race([fin, new Promise(r => setTimeout(() => r('STALL'), 20000))])
  const ok = Buffer.concat(got).equals(body)
  const dp = ev.filter(x => x.startsWith('DOUBLE')).length
  console.log(name, piece, mode, r, 'bodyOk=' + ok, 'whilePaused=' + whilePaused, 'double=' + dp, ev.filter(x => x.startsWith('DOUBLE'))[0] || '', 'stray=' + ev.filter(x => x === 'STRAY_RESUME').length)
}
;(async () => {
  for (const name of ['gzip', 'gd', 'br']) for (const piece of [1024, 65536]) for (const mode of [0, 1, 2]) await run(name, piece, mode)
})()
JS
node .probe-fr4b.js
rm -f .probe-fr4b.js
