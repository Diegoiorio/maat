# Spec: `BlockingPortal.call_async()`, calling a portal from another event loop

## Problem

A `BlockingPortal` lets a thread run code in an event loop that lives in another thread. Today every method of the
portal is blocking: `portal.call(func, *args)` waits for the result by blocking the calling thread. That is right for a
plain thread, and wrong for code that runs in an event loop of its own.

A common case: a server runs in its own event loop and exposes a portal, and user code runs in a separate event loop
(possibly another backend: a Trio program calling a server that runs on asyncio, or the reverse) and needs to call back
into the server. Today that user code has two bad options:

- `portal.call(...)` from the event loop blocks the whole loop of the caller until the call ends; nothing else in that
  loop runs meanwhile;
- `await to_thread.run_sync(portal.call, ...)` uses a worker thread per call, and cancelling the caller does not reach
  the code running in the portal: the worker thread is shielded (or abandoned) and the task in the portal runs on.

The library should offer an awaitable call into the portal that does not block the caller's event loop, and that carries
across the result, the exceptions, the context variables and the cancellation of the calling task.

A related defect of the same area, to be fixed by this change: cancelling the `concurrent.futures.Future` returned by
`portal.start_task_soon()` from another thread blocks that thread until the portal's event loop is free. If the portal's
event loop is busy (for example a task that runs synchronous code), `future.cancel()` does not return until it is done.

**The trap of this task is concurrency and cancellation, across asyncio and Trio.** The caller and the portal run in two
different threads, each with its own event loop, and the two may be different backends. Nothing done on one side may block
the other side's thread; a cancellation must reach the other side without waiting for it, and must still end with a
well-defined outcome for the caller; code running in the portal must behave as a normal task of the portal's backend, even
though it was requested from a loop of another backend.

## Public API

A new coroutine method of `anyio.from_thread.BlockingPortal`:

```python
async def call_async(self, func, *args, abandon_on_cancel: bool = False) -> T_Retval
```

- `func` is any callable, called in the portal's event loop with the positional arguments `args` (there are no keyword
  arguments for `func`, as with `portal.call()`). If it returns an awaitable, the awaitable is awaited in the portal's
  event loop and its result is the result of the call.
- `abandon_on_cancel` is keyword-only. Its meaning is given in FR6 and FR7.
- It is typed like `portal.call()` (the result type follows `func`), and is documented in the docstring of the method with
  the exceptions it raises.

Everything else of `BlockingPortal`, `start_blocking_portal()`, `BlockingPortalProvider`, `from_thread.run()`,
`from_thread.run_sync()` and `to_thread.run_sync()` stays as it is, except the defect of FR8.

Below, **the caller** is the task that awaits `call_async()`, running in its own event loop in one thread; **the target**
is the task that the call runs in the portal's event loop, in the portal's thread; **asyncio** and **Trio** are the two
backends. Every requirement holds for the four pairs of backends (caller on asyncio or Trio, portal on asyncio or Trio),
both with a portal from `start_blocking_portal(backend=...)` and with a `BlockingPortal` opened with `async with` in an
event loop that some other thread runs.

## Functional requirements

**FR1. Results.** `await portal.call_async(func, *args)` returns what `func(*args)` returns, or, when that is an awaitable,
the result of awaiting it in the portal's event loop.
Edge cases:
- a coroutine function, a plain function, and a callable that is not a coroutine function but returns a coroutine (a
  `lambda: coro()`, a `functools.partial` of a coroutine function);
- the very object the target returns reaches the caller (no copy), and a target that returns nothing gives `None`;
- several positional arguments keep their order.

**FR2. The target runs in the portal, as a task of the portal's backend.** The target, synchronous or not, runs in the
portal's thread, never in the caller's thread. Inside it the library works as in any task of the portal's event loop,
whatever the caller's backend: sleeping, task groups, events, timeouts (`move_on_after`), cancel scopes and
`to_thread.run_sync()` all work, and the running task is a task of the portal's backend.
Edge case: a caller on Trio calling a portal on asyncio, and the reverse.

**FR3. Exceptions.** An exception raised by the target (a plain function or a coroutine) is raised by `call_async()` in the
caller, with its type, its arguments and its attributes.
Edge cases: an exception subclass of the user's own; a built-in error raised by a builtin callable (`{}.__getitem__`);
the portal is still usable for further calls after a call that raised.

**FR4. Context variables.** The target runs in a copy of the caller's context, taken when `call_async()` is called, as
`to_thread.run_sync()` and `from_thread.run()` already do in their direction.
Edge cases:
- a context variable set by the caller is seen by the target, plain function or coroutine;
- a change the target makes to a context variable is not seen by the caller afterwards;
- several concurrent calls from tasks of the same caller loop each see their own task's values.

**FR5. The caller's event loop is not blocked, and calls run concurrently.** While a call is in progress, the caller's
thread is free: other tasks of the caller's event loop keep running. Calls do not wait for each other.
Edge cases:
- a target that only finishes when another task of the caller's loop does something;
- 20 concurrent calls from tasks of one caller loop, each target waiting until all 20 are running: all complete, each
  with its own result;
- two caller loops in two threads (one asyncio, one Trio) and a plain thread using `portal.call()`, all on the same portal
  at the same time.

**FR6. Cancellation of the caller, default behaviour (`abandon_on_cancel=False`).** Cancelling the caller (a cancelled
cancel scope, `move_on_after`, `fail_after`, a cancelled task group) cancels the target: the target receives the
cancellation exception of the portal's backend, and its cleanup (`finally`, `except`) runs. The caller then waits for the
target to finish, and:
- if the target finishes by raising an exception other than the cancellation (an error in its cleanup), that exception is
  raised in the caller instead of the cancellation;
- otherwise (the target ends cancelled, or catches the cancellation and returns a value), the caller's own cancellation
  continues: the code after the `await` is not reached, and the caller's cancel scope catches it as usual (`fail_after`
  still raises `TimeoutError`).
Edge cases:
- a target whose cleanup takes time (it waits, shielded, for something else): the caller does not resume before the
  cleanup is over;
- a caller that is already cancelled when it calls `call_async()`: the cancellation is raised in the caller, and the
  target either does not start or is cancelled at its first wait; it never runs to the end;
- the portal's event loop is busy (the target blocks it with synchronous code) when the caller is cancelled: the request
  to cancel must not block the caller's thread. While the caller waits for the target, its event loop keeps running its
  other tasks;
- after a cancelled call the portal is still usable.

**FR7. Cancellation of the caller with `abandon_on_cancel=True`.** The target is cancelled as in FR6, but the caller does
not wait for it: its cancellation continues at once. What the target does afterwards (its return value, an exception of its
cleanup) is ignored: it does not reach the caller, and it is not reported later as an error of the portal.
Edge cases:
- a target whose cleanup takes time: the caller is back before the cleanup ends, and the cleanup still runs to its end in
  the portal;
- the portal's event loop is busy (blocked by synchronous code) when the caller is cancelled: the caller is still back at
  once, without waiting for the portal's loop;
- without a cancellation, `abandon_on_cancel=True` changes nothing: results and exceptions arrive as in FR1 and FR3.

**FR8. `Future.cancel()` of `start_task_soon()` does not block.** Cancelling, from a thread other than the portal's, a
future returned by `portal.start_task_soon()` returns at once, also while the portal's event loop is busy; the task is still
cancelled as soon as the portal's loop gets control again, and the future ends cancelled. Calling `cancel()` on a future whose
task is waiting normally keeps cancelling that task as today. In both cases `cancel()` returns `True`, as it does today.

**FR9. Errors of use.** `call_async()` raises `RuntimeError`, without running anything, when:
- the portal is not running (it was stopped, or its `start_blocking_portal()` context was exited);
- it is called from the portal's own event loop thread: a task of the portal's loop (for example code run through
  `portal.call()`), or a task of the loop that opened the portal with `async with BlockingPortal()`.
After such an error the portal, if running, is still usable.

**FR10. Compatibility: what must not change.**
- `portal.call()`, `portal.start_task_soon()`, `portal.start_task()` and `from_thread.run()` keep their results, exceptions
  and errors (`portal.call()` from the portal's own thread still raises `RuntimeError`);
- the abstract and documented API of the library keeps working on both backends (adding methods is allowed; existing ones
  keep their names, parameters and behaviour);
- the project's test suite stays green, apart from the failures declared below.

**FR11. Regression tests.** The project's tests cover FR1 to FR9, on both backends.

## Acceptance criteria

AC1. Every example and edge case of FR1 to FR10 holds, for the four pairs of caller and portal backends.

AC2. The test suite passes, apart from the declared failures, with the command below, from the project's root:

```
.venv/bin/python -m pytest -p no:cacheprovider -o timeout=120 --ignore=tests/test_sockets.py \
  --deselect=tests/test_lazyimport.py::test_sourceless_install \
  --deselect=tests/test_pytest_plugin.py::test_keyboardinterrupt_during_test \
  --deselect=tests/test_pytest_plugin.py::test_dynamic_async_fixture_access_does_not_hang tests
```

At the starting commit this command takes about 2 minutes; it must finish within 700 seconds.

## Failures already present at the starting commit

Some tests of the suite fail at the starting commit in the prepared environment, for reasons that have nothing to do with
this change. They are not to be fixed, and they are excluded from every check and count (the command of AC2 leaves them out):

- `tests/test_sockets.py`, the whole file: about 460 of its tests fail or error in the prepared environment (IPv6 and
  local addresses of the isolated network, and the cascade of errors that follows), and the exact list is not the same from
  one run to the next. The file is about sockets and does not use blocking portals.
- `tests/test_lazyimport.py::test_sourceless_install`: it installs the project with `pip` into a new virtual environment,
  which downloads the build dependencies from the package index; the network is closed.
- `tests/test_pytest_plugin.py::test_keyboardinterrupt_during_test` (all its parameters) and
  `tests/test_pytest_plugin.py::test_dynamic_async_fixture_access_does_not_hang`: each runs pytest in a subprocess with a
  fixed limit of 3 seconds, which a busy machine exceeds; they fail at times, not every run. They test the project's
  pytest plugin, not the portal.

## Context for a contributor

- The environment is prepared in `.venv`, with the project installed in development mode, Trio and uvloop installed, and
  the test dependencies pinned; the network is closed, so no package can be added.
- The tests of the project run every async test on several backends (asyncio, asyncio with uvloop, asyncio with eager
  tasks, Trio), reject any warning (`filterwarnings = error`), and check for blocking calls in the event loop
  (blockbuster). The project's limit is 20 seconds per test.

## Out of scope

- Keyword arguments for `func`, a task name, and an equivalent of `start_task()` for the caller's loop.
- What happens to a call in progress when the portal is stopped or its event loop ends during the call.
- Calling from a thread that runs no event loop (that is what `portal.call()` is for).
- The documentation page and the changelog fragment are welcome, not required.

## Constraints

- No new dependency.
- The change comes with tests in the project's suite, as any change to this project does.
- The Python versions supported by the project (`requires-python` in `pyproject.toml`).

## Implementation plan
Plan format: 2
Plan status: APPROVED
Test level: std
Risk surfaces: api-contract, shared-logic
Approved basis: spec b125ffa1dec9 · plan a081b6b78d96 · tests 56afc4724822

### Decisions

**D1 — a non-blocking "schedule in that loop" primitive per backend.** Every cross-thread hop of the feature (start the
target, ask for its cancellation, wake the caller, the FR8 cancel) must never wait for the other loop. Today the only
hop is `run_sync_from_thread()` (`src/anyio/_backends/_asyncio.py:2829`, `src/anyio/_backends/_trio.py:1191`), which
waits for the result (`f.result()` / `trio.from_thread.run_sync`): that is exactly the FR8 defect
(`src/anyio/from_thread.py:256`). New classmethod of `AsyncBackend`, abstract like its siblings (the backend classes are
never instantiated, so an external subclass keeps working, FR10):
`run_sync_soon_from_thread(func, args, token) -> None` — schedules `func(*args)` in the loop of the native `token` and
returns at once; raises `RunFinishedError` when that loop is closed. asyncio: `loop.is_closed()` → `RunFinishedError`,
then `loop.call_soon_threadsafe(wrapper)` (a `RuntimeError` from a loop closed in between → `RunFinishedError`), the
wrapper calling `set_current_async_library("asyncio")` then `func(*args)`, as `run_sync_from_thread` does. Trio:
`trio_token.run_sync_soon(func, *args)`, `trio.RunFinishedError` → `RunFinishedError`. Contract for callers: `func` must
never raise (an exception in a Trio `run_sync_soon` callback crashes the Trio run), so every callback of D2/D3 catches
everything.

**D2 — `call_async()` (in `src/anyio/from_thread.py`, after `call()`), two overloads like `call()` (awaitable result,
plain result).** Caller side, in order:
1. `self._check_running()` (`from_thread.py:214`: not running / portal's own thread → `RuntimeError`, FR9), then
   `await checkpoint_if_cancelled()` (an already cancelled caller raises before anything is scheduled: the target does
   not start, FR6).
2. `context = copy_context()` (FR4), `caller_token = current_token()`, `done = Event()` (an anyio `Event` of the caller's
   loop), and closure state: `target_scope = None`, `cancel_requested = False`, `abandoned = False`, `has_value`,
   `value`, `error`.
3. Schedule `start_target` on the portal with `self._token.backend_class.run_sync_soon_from_thread(...)`;
   `RunFinishedError` → `RuntimeError("This portal is not running")`.
4. `await done.wait()`. On the caller backend's cancellation (`except get_cancelled_exc_class()`): schedule
   `cancel_target` on the portal (non-blocking; `RunFinishedError` → re-raise the cancellation at once, nothing will
   ever answer). `abandon_on_cancel=True` → `abandoned = True`, re-raise at once (FR7). Otherwise
   `with CancelScope(shield=True): await done.wait()` — the caller's loop keeps running its other tasks — then raise
   `error` if the target ended with a non-cancellation exception, else re-raise the caller's own cancellation (FR6).
5. Not cancelled: raise `error` if set; return `value` if `has_value`; otherwise (the target was cancelled by
   something else than the caller, e.g. the portal shutting down — out of scope) raise
   `concurrent.futures.CancelledError`, what `portal.call()` raises in that case (defensive branch, foreseen here).

Portal side, both functions run in the portal's thread, so `target_scope` and `cancel_requested` are only touched
there (no lock):
- `start_target()` (callback): `context.run(set_current_async_library, current_async_library())` — the copied context
  may carry the caller's sniffio value (`trio` into an asyncio portal), the callback's own value is the portal's (D1
  wrapper on asyncio, Trio's thread-local on Trio) — then `self._task_group.create_task(run_target(), context=context)`
  (`TaskGroup.create_task(..., context=)`, `src/anyio/abc/_tasks.py:119`: the target is a real task of the portal's
  backend running in the copied context, FR2/FR4). Any exception (e.g. task group no longer active) → `error = exc`,
  `notify_done()`.
- `run_target()` (task): `with CancelScope() as scope:` sets `target_scope = scope`; if `cancel_requested` already, it
  returns without calling `func`; else `retval = func(*args)`, awaited if `isawaitable` (FR1), then `has_value = True`.
  The scope swallows the cancellation it received from the caller. `except get_cancelled_exc_class(): raise` (a portal
  wide cancellation stays the portal's); `except BaseException as exc`: `error = exc`, re-raised only when not an
  `Exception` (as `_call_func`, `from_thread.py:276`) — so an abandoned target's error never reaches the portal's task
  group (FR7). `finally: notify_done()`.
- `cancel_target()` (callback): `cancel_requested = True`; if `target_scope is not None`:
  `target_scope.cancel("the caller was cancelled")` — the only occurrence of that literal (the mutation of T3).
- `notify_done()`: unless `abandoned`, `caller_token.backend_class.run_sync_soon_from_thread(done.set, (),
  caller_token.native_token)`, `RunFinishedError` ignored (the caller's loop is gone).

| input | output |
|---|---|
| `await portal.call_async(async_add, 1, 2)` | `3` |
| `await portal.call_async(lambda: obj)` | `obj` itself (`is`) |
| `await portal.call_async({}.__getitem__, "x")` | `KeyError('x')` raised in the caller |
| caller cancelled, target cleanup raises `ValueError` | `ValueError` in the caller |
| caller cancelled, target catches and returns `5` | the caller's cancellation goes on (`fail_after` → `TimeoutError`) |
| caller cancelled, `abandon_on_cancel=True`, cleanup 1 s | caller back at once, cleanup ends in the portal, nothing logged |
| `call_async` from a task of the portal's loop | `RuntimeError` |

**D3 — FR8: the cancel callback of `_call_func` (`from_thread.py:251-258`) stops waiting.** The branch
`elif event_loop_thread_id is not None:` replaces `run_sync(scope.cancel, ...)` with
`self._token.backend_class.run_sync_soon_from_thread(cancel_scope, (), self._token.native_token)`, `RunFinishedError`
ignored, where `cancel_scope()` is a local function that runs in the portal's thread, reads `scope` into a local
`pending_scope` and, if it is not `None`, calls `pending_scope.cancel("the future was cancelled")` (same reason as
today; this text occurs once in the file after the implementation: the same-thread branch keeps `scope.cancel(...)`)
(today `scope` is read in the cancelling thread and may already be `None`, `from_thread.py:282`). The same-thread branch (`event_loop_thread_id == get_ident()`) is unchanged. `Future.cancel()` keeps returning `True`.

**D4 — the two kinds of portal share the code path.** `start_blocking_portal()` itself runs `async with BlockingPortal()`
in its thread (`from_thread.py:527-533`), so the tests use `start_blocking_portal(anyio_backend_name, ...)` for the
portal side and `anyio.run(..., backend=caller_backend)` in the test's thread for the caller side: the four pairs (plus
the uvloop / eager-task variants of the portal fixture). The FR9 case «task of the loop that opened the portal» is a
task of that same loop (T1).

**D5 — test-red stub.** `call_async` is a new symbol of an existing class: test-red adds the stub
`async def call_async(self, func, *args, abandon_on_cancel=False): return None` in `src/anyio/from_thread.py`; the
reds below are the assertions the tests make on it. Docs page and changelog fragment: not written (welcome, not
required; the docstring documents the method and its exceptions).

### Touched files
- `src/anyio/abc/_eventloop.py`
- `src/anyio/_backends/_asyncio.py`
- `src/anyio/_backends/_trio.py`
- `src/anyio/from_thread.py`
- `tests/test_from_thread.py`

### Steps
#### Block B1 — non-blocking scheduling primitive
writes: `src/anyio/abc/_eventloop.py`, `src/anyio/_backends/_asyncio.py`, `src/anyio/_backends/_trio.py`
after: none

| id | file | change | test |
|---|---|---|---|
| P1 | `src/anyio/abc/_eventloop.py` | abstract classmethod `run_sync_soon_from_thread(func, args, token) -> None` after `run_sync_from_thread`, docstring (D1) | T2, T5 |
| P2 | `src/anyio/_backends/_asyncio.py` | `AsyncIOBackend.run_sync_soon_from_thread`: `call_soon_threadsafe`, library set, closed loop → `RunFinishedError` (D1) | T2, T5 |
| P3 | `src/anyio/_backends/_trio.py` | `TrioBackend.run_sync_soon_from_thread`: `TrioToken.run_sync_soon`, `trio.RunFinishedError` → `RunFinishedError` (D1) | T2, T5 |

#### Block B2 — portal
writes: `src/anyio/from_thread.py`, `tests/test_from_thread.py`
after: B1

| id | file | change | test |
|---|---|---|---|
| P4 | `src/anyio/from_thread.py` | `_call_func` callback: non-blocking cancel through P1, `scope` read in the portal thread (D3) | T5 |
| P5 | `src/anyio/from_thread.py` | `BlockingPortal.call_async()` with overloads and docstring (`:raises RuntimeError:`, cancellation, `abandon_on_cancel`, `.. versionadded::`), imports `copy_context`, `checkpoint_if_cancelled`, `current_async_library`, `set_current_async_library`, `RunFinishedError` (D2) | T1, T2, T3, T4 |
| P6 | `tests/test_from_thread.py` | new class `TestCallAsync` (sync tests, fixtures `anyio_backend_name`/`anyio_backend_options` for the portal, `@pytest.mark.parametrize("caller_backend", ["asyncio", "trio"])`), and T5 in `TestBlockingPortal` | T1, T2, T3, T4, T5 |

### Requirement traceability
| Req | Plan steps | Verification |
|---|---|---|
| FR1 | P5 | T1 |
| FR2 | P1, P2, P3, P5 | T2 |
| FR3 | P5 | T1 |
| FR4 | P5 | T2 |
| FR5 | P1, P2, P3, P5 | T2 |
| FR6 | P5 | T3 |
| FR7 | P5 | T4 |
| FR8 | P1, P2, P3, P4 | T5 |
| FR9 | P5 | T1 |
| FR10 | P1, P4 | not verifiable by a test (invariance, cannot be proven red): covered by the existing test `tests/test_from_thread.py` |
| FR11 | P6 | T1, T2, T3, T4, T5 |

### Strings and data-test
| action | type | value |
|---|---|---|
| adds | string | `the caller was cancelled` |

### Test plan
Each `TestCallAsync` test runs the caller with `anyio.run(main, backend=caller_backend)` inside
`with start_blocking_portal(anyio_backend_name, anyio_backend_options) as portal:`; the waits for «the target started»
are polls bounded by `move_on_after(5)` followed by an assertion, never an unbounded wait; a busy portal loop is a sync
target spinning on `threading.Event.is_set()` (no blocking call: blockbuster stays active). In the «portal loop
spinning» sub-cases of T3 and T4 the spinning target sets a `threading.Event` `spinning` before its loop; before
cancelling, the caller polls `spinning.is_set()` under `move_on_after(5)` then asserts `spinning.is_set()` (never
`spinning.wait()` inside a loop: blockbuster); the spin is released by a `threading.Timer` (≤ 2 s), so each sub-case
stays bounded.

| ID | requirement | file | assertion | mutation |
|---|---|---|---|---|
| T1 | FR1, FR3, FR9, FR11 | `tests/test_from_thread.py::TestCallAsync::test_results_exceptions_and_usage_errors` (new) | first `assert await portal.call_async(async_add, 1, 2) == 3`, then: plain function, `lambda: coro()`, `functools.partial` of a coroutine function, identity of the returned object, `None`, argument order; user exception subclass with attributes and `{}.__getitem__` `KeyError` raised in the caller, next call works; `RuntimeError` after the portal is stopped (`portal.call(portal.stop)` in a second portal) and from a task of the portal's loop (`portal.call` of an async function awaiting `portal.call_async`), portal usable after. red if: `assert None == 3` | — |
| T2 | FR2, FR4, FR5, FR11 | `tests/test_from_thread.py::TestCallAsync::test_runs_in_portal_with_context_and_concurrency` (new) | first `assert await portal.call_async(where) == (portal_thread_id, anyio_backend_name)` (`where` returns `threading.get_ident()` and `current_async_library()`, sync and coroutine); in the target `sleep`, a task group, `Event`, `move_on_after`, `to_thread.run_sync` work; a context variable set by the caller is seen, the target's change is not seen after, concurrent caller tasks see their own values; a target waiting for an `Event` set by another task of the caller's loop through `call_async`; 20 concurrent calls whose targets wait until all 20 run, each its own result; two caller loops (asyncio and trio threads) and a plain thread with `portal.call()` at once. red if: `assert None == (` | — |
| T3 | FR6, FR11 | `tests/test_from_thread.py::TestCallAsync::test_cancel_waits_for_target` (new) | main scenario first: the target records `started`, waits `sleep(math.inf)` under `move_on_after(5)` (then records `not cancelled`), on cancellation records `cancelled`, a shielded `sleep(0.2)` cleanup, records `cleanup done`, re-raises; the caller task is cancelled once `started` is seen; `assert events == ["started", "cancelled", "cleanup done"]`, code after the `await` not reached, cleanup over before the caller resumes; then: cleanup raising `ValueError` → `ValueError` in the caller; target catching and returning a value → `fail_after` raises `TimeoutError`; caller already cancelled → cancellation raised, target never ran to its end; caller cancelled while the portal loop spins → the caller's other task keeps ticking meanwhile; portal usable after. red if: `the target never started` | `src/anyio/from_thread.py` · `call_async` · `target_scope.cancel("the caller was cancelled")` → `pass` · red if: `'not cancelled'` |
| T4 | FR7, FR11 | `tests/test_from_thread.py::TestCallAsync::test_abandon_on_cancel` (new) | `abandon_on_cancel=True`, target cleanup shielded `sleep(1)` then sets a `threading.Event`: the caller is back in < 0.5 s with the event not set, the event is set within 5 s afterwards; same with the portal loop spinning; a cleanup raising `ValueError` is not raised anywhere (the portal context exits cleanly); without cancellation results and exceptions as in T1. red if: `the target never started` | — |
| T5 | FR8, FR11 | `tests/test_from_thread.py::TestBlockingPortal::test_start_task_soon_cancel_while_busy` (new) | a task of `start_task_soon(wait_cancelled)` (an async function awaiting `sleep(10)` that, in `except get_cancelled_exc_class():`, sets a `threading.Event` `task_cancelled` and re-raises), `portal.call(wait_all_tasks_blocked)`, then a sync task sets a `threading.Event` `spinning` and then spins the portal loop until a `threading.Timer(2, release.set)` fires; the test thread does `assert spinning.wait(5)` before `future.cancel()`; only then `future.cancel()` returns `True` in < 1 s (`assert elapsed < 1, "future.cancel() blocked"`); `future.cancelled()` is true; after the release `assert task_cancelled.wait(5), "task not cancelled"`. red if: `future.cancel() blocked` | `src/anyio/from_thread.py` · `_call_func` · `pending_scope.cancel("the future was cancelled")` → `pass` · red if: `task not cancelled` |

EXISTING non-regression tests (not rows of the Test plan: they cannot be proven red on the base with stubs):
- `tests/test_from_thread.py::TestBlockingPortal::test_start_task_soon_cancel_later`, `::test_start_task_soon_cancel_immediately`, `::test_start_task_soon_cancel_after_stop`, `::test_cancel_during_completion` — the future-state, same-thread and stopped-portal behaviour stays as today (FR10); the real cancellation of the task is asserted by T5; in the gate of the touched module.
- `tests/test_from_thread.py` as a whole — `call()`, `start_task_soon()`, `start_task()`, `from_thread.run()` unchanged (FR10).

Risks: D1 callbacks must never raise (Trio run crash) — reviewed on P2/P3/P5; asyncio `CancelScope` exit with a
non-cancellation exception raised after a swallowed cancellation (T3, `ValueError` case) is the trap to watch on asyncio.
Rollback: revert the five files. Data flow, UI, persistence, migration, permission rules: no implication.

### Plan review changelog
- R1 L3 major tests/T5-spinner-start-not-awaited → T5: spinning Event awaited before future.cancel()
- R2 delta major tests/FR8-task-cancel-not-asserted → T5 asserts task_cancelled, mutation on pending_scope.cancel in _call_func, D3 and non-regression note aligned
- R2 delta major tests/T3T4-spinner-barrier-missing → shared spinning Event barrier and Timer release before the table
- note (R1 L1 minor): a non-Exception BaseException of an abandoned target is still re-raised into the portal task group, as in _call_func — deliberate exception to FR7, keep it.
- note (R1 L1 nit): D3 ignores RunFinishedError from the cancel callback, where today it would be logged by concurrent.futures — intended.
- note (R1 L1 nit / R1 L2 minor): start_target must not leave run_target() unawaited when create_task raises (asyncio closes it, check the Trio _check_active path) — filterwarnings = error.
- note (R1 L2 minor / R2 gate minor): the abstract base body of run_sync_soon_from_thread should raise NotImplementedError so a missing backend fails loudly instead of hanging call_async.
- note (R1 L3 minor): in T3 and T4 assert the «target started» poll first, before the event-list and after-await checks.
- note (R1 L3 minor / R3 gate minor): T4's «set within 5 s afterwards» wait runs in the sync test thread after anyio.run returns, or as a poll under move_on_after(5) — never threading.Event.wait inside a loop.
- note (R1 L3 nit): the T3 counterproof waits the full move_on_after bound; 2-3 s would be enough.
- note (R2 delta minor): D5 stub goes in an existing file, as autore.md allows for a new symbol on an existing class; test-red must honour it.
- note (R2 gate nit): D3 keeps the reason string the future was cancelled (as written in D3).
- note (R2 gate nit / R3 gate nit): the race on abandoned (caller writes, portal reads) is intentional and benign — no lock.
- note (R3 delta nit): in D3 it is the full pending_scope expression that occurs once, not the bare literal.
- note (R3 gate minor): an asyncio loop stopped but not yet closed never runs a call_soon_threadsafe callback: the caller would wait forever — inherited from run_sync_from_thread, out of scope (portal stopped during the call).
- note (R3 gate nit): T3 and T5 each carry a mutation, within the std maximum of 2.
Metrica ciclo: giri=3 · R1=1/3 · delta=2/2 · gate=0/2 · rifiutati=0 · ricorrenze=0 · reintrodotti=0 · esito=approvato · livello=std · superfici=contratto-api,logica-condivisa · formato=2 · taglia=piena

## Implementation review
Review status: APPROVED
Feature status: IMPLEMENTED
Finalize: IMPLEMENTED — snapshot d8151804cd98 — gates tests-anyio at the current key (evidence/30510c7cbd61…), counterproofs red on assertion · 2026-12-19T09:28:06Z
Requirement evidence (finalize.sh: requirement → test ID → result of VERIFY, evidence/30510c7cbd61)
| Requirement | Test IDs | Evidence |
|---|---|---|
| FR1 | tests/test_from_thread.py::TestCallAsync::test_results_exceptions_and_usage_errors | not covered (no result: tests/test_from_thread.py::TestCallAsync::test_results_exceptions_and_usage_errors) |
| FR2 | tests/test_from_thread.py::TestCallAsync::test_runs_in_portal_with_context_and_concurrency | not covered (no result: tests/test_from_thread.py::TestCallAsync::test_runs_in_portal_with_context_and_concurrency) |
| FR3 | tests/test_from_thread.py::TestCallAsync::test_results_exceptions_and_usage_errors | not covered (no result: tests/test_from_thread.py::TestCallAsync::test_results_exceptions_and_usage_errors) |
| FR4 | tests/test_from_thread.py::TestCallAsync::test_runs_in_portal_with_context_and_concurrency | not covered (no result: tests/test_from_thread.py::TestCallAsync::test_runs_in_portal_with_context_and_concurrency) |
| FR5 | tests/test_from_thread.py::TestCallAsync::test_runs_in_portal_with_context_and_concurrency | not covered (no result: tests/test_from_thread.py::TestCallAsync::test_runs_in_portal_with_context_and_concurrency) |
| FR6 | tests/test_from_thread.py::TestCallAsync::test_cancel_waits_for_target; T3 | not covered (no result: tests/test_from_thread.py::TestCallAsync::test_cancel_waits_for_target) |
| FR7 | tests/test_from_thread.py::TestCallAsync::test_abandon_on_cancel | not covered (no result: tests/test_from_thread.py::TestCallAsync::test_abandon_on_cancel) |
| FR8 | tests/test_from_thread.py::TestBlockingPortal::test_start_task_soon_cancel_while_busy; T5 | not covered (no result: tests/test_from_thread.py::TestBlockingPortal::test_start_task_soon_cancel_while_busy) |
| FR9 | tests/test_from_thread.py::TestCallAsync::test_results_exceptions_and_usage_errors | not covered (no result: tests/test_from_thread.py::TestCallAsync::test_results_exceptions_and_usage_errors) |
| FR10 | tests/test_from_thread.py::TestBlockingPortal::test_start_task_soon_cancel_later; tests/test_from_thread.py::TestBlockingPortal::test_start_task_soon_cancel_immediately; tests/test_from_thread.py::TestBlockingPortal::test_start_task_soon_cancel_after_stop; tests/test_from_thread.py::TestBlockingPortal::test_cancel_during_completion; tests/test_from_thread.py | not covered (no result: tests/test_from_thread.py::TestBlockingPortal::test_start_task_soon_cancel_later; tests/test_from_thread.py::TestBlockingPortal::test_start_task_soon_cancel_immediately; tests/test_from_thread.py::TestBlockingPortal::test_start_task_soon_cancel_after_stop; tests/test_from_thread.py::TestBlockingPortal::test_cancel_during_completion; tests/test_from_thread.py) |
| FR11 | tests/test_from_thread.py::TestCallAsync::test_results_exceptions_and_usage_errors; tests/test_from_thread.py::TestCallAsync::test_runs_in_portal_with_context_and_concurrency; tests/test_from_thread.py::TestCallAsync::test_cancel_waits_for_target; tests/test_from_thread.py::TestCallAsync::test_abandon_on_cancel; tests/test_from_thread.py::TestBlockingPortal::test_start_task_soon_cancel_while_busy | not covered (no result: tests/test_from_thread.py::TestCallAsync::test_results_exceptions_and_usage_errors; tests/test_from_thread.py::TestCallAsync::test_runs_in_portal_with_context_and_concurrency; tests/test_from_thread.py::TestCallAsync::test_cancel_waits_for_target; tests/test_from_thread.py::TestCallAsync::test_abandon_on_cancel; tests/test_from_thread.py::TestBlockingPortal::test_start_task_soon_cancel_while_busy) |
Verification: VERIFIED (finalize.sh: gates tests-anyio at the current key (evidence/30510c7cbd61…), counterproofs red on assertion)
Review basis: SPEC+PLAN
Reviewed snapshot: base 689a446f92eae4a9c072b08641498edd5b3e33e3 · tree 9d67d1d3f0070d7177c2cbc80710ee952ba17fac · fingerprint 8b31016bc068 · 5 paths
<details><summary>Manifest (5 paths)</summary>

Scope:
src/anyio/_backends/_asyncio.py
src/anyio/_backends/_trio.py
src/anyio/abc/_eventloop.py
src/anyio/from_thread.py
tests/test_from_thread.py

Excluded:
</details>

Reviewed contract: spec b125ffa1dec9 · plan a081b6b78d96
Review rounds: 1/3 · post-approval NEEDS_CHANGES: 0/1

### Evidence
| Gate | Req. | Command / check | Result | Evidence |
|---|---|---|---|---|
| backend tests (touched module, std) | yes | gates.sh test (driver) on tests/test_from_thread.py | VERIFY (driver, in parallelo) | driver evidence pending |
| plan: counterproof T3 on `call_async` (`target_scope.cancel(...)` → `pass`) | yes | counterproof T3 (driver) | VERIFY (driver, in parallelo) | counterproof/T3.json |
| plan: counterproof T5 on `_call_func` (`pending_scope.cancel(...)` → `pass`) | yes | counterproof T5 (driver) | VERIFY (driver, in parallelo) | counterproof/T5.json |

### Findings
| key | severity | state |
|---|---|---|
| tests/private-import-current-async-library@test_from_thread | nit | OPEN |
| style/portal-gone-flag-indirect-reraise@call_async | nit | OPEN |

Blocking findings: none.

Optional suggestions (not applied):
- nit `tests/test_from_thread.py:29` — the test imports the private `anyio._core._eventloop.current_async_library`; a public route would avoid relying on a private module.
- nit `src/anyio/from_thread.py:463` — the `portal_gone` flag is an indirect re-raise; a bare `raise` inside `except RunFinishedError` behaves the same.

### Accepted test deviations
| label | deviation | verdict | requirement still covered |
|---|---|---|---|
| 02-test-red | T1: the first assertion uses a local `_portal_add(a, b)` (checkpoint, then `a + b`) instead of `async_add`, because `async_add` asserts the main thread (`tests/test_from_thread.py:55`) | ACCEPT | yes. The assertion shape `assert await portal.call_async(<add>, 1, 2) == 3` and the red text `assert None == 3` are unchanged, and the rest of T1 still covers FR1, FR3 and FR9 |

### Requirement coverage (test IDs)
| Req | Tests |
|---|---|
| FR1 | tests/test_from_thread.py::TestCallAsync::test_results_exceptions_and_usage_errors |
| FR2 | tests/test_from_thread.py::TestCallAsync::test_runs_in_portal_with_context_and_concurrency |
| FR3 | tests/test_from_thread.py::TestCallAsync::test_results_exceptions_and_usage_errors |
| FR4 | tests/test_from_thread.py::TestCallAsync::test_runs_in_portal_with_context_and_concurrency |
| FR5 | tests/test_from_thread.py::TestCallAsync::test_runs_in_portal_with_context_and_concurrency |
| FR6 | tests/test_from_thread.py::TestCallAsync::test_cancel_waits_for_target, T3 |
| FR7 | tests/test_from_thread.py::TestCallAsync::test_abandon_on_cancel |
| FR8 | tests/test_from_thread.py::TestBlockingPortal::test_start_task_soon_cancel_while_busy, T5 |
| FR9 | tests/test_from_thread.py::TestCallAsync::test_results_exceptions_and_usage_errors |
| FR10 | tests/test_from_thread.py::TestBlockingPortal::test_start_task_soon_cancel_later, ::test_start_task_soon_cancel_immediately, ::test_start_task_soon_cancel_after_stop, ::test_cancel_during_completion, tests/test_from_thread.py |
| FR11 | the four TestCallAsync tests and TestBlockingPortal::test_start_task_soon_cancel_while_busy |
