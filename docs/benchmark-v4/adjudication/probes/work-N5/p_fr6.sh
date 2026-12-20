cat > .probe-fr6.js <<'JS'
'use strict'
const zlib = require('node:zlib')
const crypto = require('node:crypto')
const decompress = require('./lib/interceptor/decompress')
const body = Buffer.concat([crypto.randomBytes(200000), Buffer.alloc(800000, 'a')])
async function run (enc, reportMode) {
  const data = enc === 'gzip' ? zlib.gzipSync(body) : zlib.deflateSync(zlib.gzipSync(body))
  const ev = []
  let h
  const tctl = {
    paused: false, aborted: false, reason: null, rawHeaders: [], rawTrailers: [],
    pause () {}, resume () {},
    abort (r) {
      this.aborted = true; this.reason = r
      if (reportMode === 'other') h.onResponseError(tctl, new Error('other'))
      if (reportMode === 'same') h.onResponseError(tctl, r)
    }
  }
  const consumer = {
    onRequestStart () {},
    onResponseStart () {},
    onResponseData (c, chunk) {
      ev.push('data')
      if (ev.length === 1) { c.pause(); setTimeout(() => c.abort(new Error('myreason')), 20) }
    },
    onResponseEnd () { ev.push('end') },
    onResponseError (c, e) { ev.push('error:' + e.message) }
  }
  const dispatch = decompress()((opts, handler) => { h = handler; return true })
  dispatch({ method: 'GET', path: '/', origin: 'http://x' }, consumer)
  h.onRequestStart(tctl, {})
  h.onResponseStart(tctl, 200, { 'content-encoding': enc === 'gzip' ? 'gzip' : 'gzip, deflate' }, 'OK')
  h.onResponseData(tctl, data)
  h.onResponseEnd(tctl, {})
  await new Promise(r => setTimeout(r, 300))
  console.log(enc, 'transport reports=' + reportMode, JSON.stringify(ev.filter(e => e !== 'data')), 'dataCount=' + ev.filter(e => e === 'data').length)
}
;(async () => {
  for (const enc of ['gzip', 'gd']) for (const m of ['none', 'same', 'other']) await run(enc, m)
})()
JS
node .probe-fr6.js
rm -f .probe-fr6.js
