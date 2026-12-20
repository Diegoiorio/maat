// node-junit-reporter.mjs — part of the format adapter of the benchmark (see node-junit.py, next to it): a reporter of
// the Node test runner that writes one JSON line per finished test (test:pass, test:fail) and per file-level message,
// for node-junit.py to turn into JUnit. Not part of the project.
function text (v) {
  if (v === undefined || v === null) return ''
  if (typeof v === 'string') return v
  if (v instanceof Error) return v.message ?? String(v)
  try { return JSON.stringify(v) } catch { return String(v) }
}

function errorParts (err) {
  if (!err) return { msg: '', stack: '' }
  const cause = err.cause !== undefined && err.cause !== null ? err.cause : err
  let msg = text(cause)
  if (!msg) msg = text(err)
  let stack = ''
  if (cause && typeof cause === 'object' && typeof cause.stack === 'string') stack = cause.stack
  else if (typeof err.stack === 'string') stack = err.stack
  // assertion details that the message alone may not carry
  if (cause && typeof cause === 'object' && 'expected' in cause && 'actual' in cause && cause.code === 'ERR_ASSERTION') {
    stack += '\nactual: ' + text(cause.actual) + '\nexpected: ' + text(cause.expected)
  }
  return { msg, stack }
}

export default async function * nodeJunitReporter (source) {
  for await (const ev of source) {
    const d = ev.data ?? {}
    if (ev.type === 'test:pass' || ev.type === 'test:fail') {
      const { msg, stack } = ev.type === 'test:fail' ? errorParts(d.details?.error) : { msg: '', stack: '' }
      yield JSON.stringify({
        kind: ev.type === 'test:pass' ? 'pass' : 'fail',
        name: d.name ?? '',
        nesting: d.nesting ?? 0,
        file: d.file ?? null,
        line: d.line ?? null,
        skip: d.skip !== undefined && d.skip !== false,
        todo: d.todo !== undefined && d.todo !== false,
        type: d.details?.type ?? 'test',
        ms: d.details?.duration_ms ?? 0,
        msg,
        stack
      }) + '\n'
    } else if (ev.type === 'test:stderr' || ev.type === 'test:stdout') {
      yield JSON.stringify({ kind: ev.type === 'test:stderr' ? 'stderr' : 'stdout', file: d.file ?? null, text: d.message ?? '' }) + '\n'
    }
  }
}
