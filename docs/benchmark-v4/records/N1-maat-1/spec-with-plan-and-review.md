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
Approved basis: spec b125ffa1dec9 · plan c4a2ecbf64f4 · tests d41d130d32fb

### Decisions

**D1 — a non-blocking cross-thread primitive per backend.** Every existing way to reach another event loop
(`from_thread.run_sync(..., token=)`, `run_async_from_thread`) waits for the result, i.e. blocks the calling thread
until the other loop is free: that is exactly the defect of FR8 (`src/anyio/from_thread.py:256`, `run_sync(scope.cancel, ...)`
inside `Future.cancel()`) and would block either side in `call_async()`. New classmethod
`AsyncBackend.run_sync_soon_from_thread(func, args, token) -> None`: schedules `func(*args)` in the loop of the native
`token` and returns at once; raises `RunFinishedError` when that loop is gone. Concrete in the abc (raises
`NotImplementedError`, so no existing subclass breaks — FR10), overridden by both backends: asyncio
`loop.call_soon_threadsafe(wrapper)` (the wrapper sets the async library to `"asyncio"`, as `run_sync_from_thread`
does at `src/anyio/_backends/_asyncio.py:2836`; the `RuntimeError` of a closed loop becomes `RunFinishedError`), Trio
`TrioToken.run_sync_soon(func, *args)` (`trio.RunFinishedError` becomes `RunFinishedError`). Contract: `func` must
not raise (a raise in a Trio `run_sync_soon` callback crashes the run); every callback this plan schedules is
`Event.set`, `CancelScope.cancel` or a wrapper that catches.

**D2 — `call_async()` = a task in the portal + two one-way wake-ups.** Caller side (`call_async`, in order):
1. `self._check_running()` (FR9: stopped portal, or the portal's own loop thread — which is also the thread of the
   loop that opened it with `async with`), then `await checkpoint_if_cancelled()` (FR6, already-cancelled caller: the
   target never starts); nothing is scheduled before these two.
2. `caller_token = current_token()`, `done = Event()` (an anyio Event of the caller loop), `future = Future()`
   (concurrent), `state = _AsyncCallState()`, `context = copy_context()` (FR4, taken at call time).
3. `future.add_done_callback(notify)`; `notify` runs in the portal thread when the target ends and calls
   `caller_token.backend_class.run_sync_soon_from_thread(done.set, (), caller_token.native_token)`, swallowing
   `RunFinishedError` (an abandoned caller whose loop is gone).
4. `portal_backend.run_sync_soon_from_thread(context.run, (self._start_async_call, func, args, future, state), portal_native)`;
   `RunFinishedError` → `RuntimeError("This portal is not running")`.
5. `await done.wait()`; on success `return future.result()` (value, or the target's exception — FR1, FR3).
6. `except get_cancelled_exc_class():` schedule `state.cancel` in the portal with `run_sync_soon_from_thread` (never
   blocks, also with a busy portal loop — FR6, FR7; `RunFinishedError` swallowed); then the single line
   `if not abandon_on_cancel:` guards: `with CancelScope(shield=True): await done.wait()`, and if the future holds an
   exception that is not a cancellation, `raise` that exception (FR6, error in cleanup); finally the bare `raise`
   re-raises the caller's own cancellation (FR6 otherwise, FR7 always). With `abandon_on_cancel=True` the outcome of
   the target is left in the future, which nobody reads (FR7: never reported).

Portal side, all in the portal thread:
- `_start_async_call(func, args, future, state)` runs inside `context.run` (the copy of the caller's context):
  `set_current_async_library(self._asynclib_name)` (the name stored in `__init__` from `current_async_library()`:
  a Trio caller's copied context must not make an asyncio target think it is on Trio — FR2), then
  `self._task_group.start_soon(self._run_async_call, func, args, future, state)`; asyncio `create_task` and Trio
  `spawn_impl` both copy the current context, so the target gets its own copy of the caller's (FR4: the caller never
  sees the target's changes). Defensive: an `Exception` from `start_soon` (task group already closed) is set on the
  future as `RuntimeError("This portal is not running")`, so the caller is not left waiting.
- `_run_async_call`: `with CancelScope() as scope:` stores the scope in `state.scope`, cancels it at once if
  `state.cancel_requested`, `await checkpoint_if_cancelled()` (a cancel that arrived before the task started: the
  target is not called), then `retval = func(*args)`, awaited if `isawaitable(retval)` (FR1: plain function, coroutine
  function, a callable returning a coroutine), `future.set_result(retval)`. `except get_cancelled_exc_class():`
  `future.cancel()` (not re-raised, as `_call_func` does at `src/anyio/from_thread.py:268`); `except BaseException as exc:`
  `future.set_exception(exc)`, re-raised only when not an `Exception` (as `_call_func`); `finally:` if the future is not
  done (our scope absorbed the cancellation) `future.cancel()`, and `state.scope = None`.
- `_AsyncCallState` (new private class, `__slots__ = ("scope", "cancel_requested")`): `cancel()` sets
  `cancel_requested = True` and, if `scope` is set, `scope.cancel("the caller of call_async() was cancelled")`. Both
  `cancel()` and `_run_async_call` run only in the portal thread, so no lock is needed; FIFO order of
  `call_soon_threadsafe` / `run_sync_soon` puts the spawn before any cancel of the same call.

| input | output |
|---|---|
| `await portal.call_async(lambda: obj)` | `obj` itself (`is`) |
| target raises `CustomError(1, attr=2)` | caller raises that `CustomError`, same args and attribute |
| caller cancelled, target cleanup sleeps 0.2 s shielded | caller resumes after the cleanup, its cancel scope catches |
| same with `abandon_on_cancel=True` | caller back at once, cleanup still ends in the portal |
| caller cancelled, target cleanup raises `CustomError` | caller raises `CustomError` (default) / nothing (abandon) |
| caller cancelled while the portal loop is blocked | caller thread not blocked; default waits, abandon returns |
| `call_async()` from the portal's loop thread, or on a stopped portal | `RuntimeError`, target not run |

**D3 — FR8.** In the `callback` of `_call_func` (`src/anyio/from_thread.py:251-258`) the branch for another thread
replaces `run_sync(scope.cancel, "the future was cancelled", token=self._token)` with
`self._token.backend_class.run_sync_soon_from_thread(scope.cancel, ("the future was cancelled",), self._token.native_token)`,
`RunFinishedError` swallowed. `Future.cancel()` itself is not touched: it already returns `True` for a pending future
and sets the cancelled state before calling the callbacks; `_call_func` still ends the cancelled future as today
(`from_thread.py:268-270`).

**D4 — typing and docs.** `call_async` has the two `@overload`s of `call()` (awaitable-returning, plain) plus
`*, abandon_on_cancel: bool = False`; docstring with `:param:`s, `:return:`, `:raises RuntimeError:` (not running,
called from the portal's loop thread), the exceptions of the target, `.. versionadded:: 4.16.0`. The
`run_sync_soon_from_thread` docstring states the must-not-raise contract and `:raises RunFinishedError:`. Two orphan
news fragments (`changelog.d/+...`, as `+capacitylimiter-asyncio.fixed.rst`). The `docs/threads.rst` page is not
touched (welcome, not required by the spec).

### Touched files
- `src/anyio/abc/_eventloop.py`
- `src/anyio/_backends/_asyncio.py`
- `src/anyio/_backends/_trio.py`
- `src/anyio/from_thread.py`
- `tests/test_from_thread.py`
- `changelog.d/+portal-call-async.added.rst` (new)
- `changelog.d/+portal-future-cancel.fixed.rst` (new)

### Steps
#### Block B1 — backends
writes: `src/anyio/abc/_eventloop.py`, `src/anyio/_backends/_asyncio.py`, `src/anyio/_backends/_trio.py`
after: none

| id | file | change | test |
|---|---|---|---|
| P1 | `src/anyio/abc/_eventloop.py` | concrete classmethod `run_sync_soon_from_thread(func, args, token) -> None` raising `NotImplementedError` (D1), next to `run_sync_from_thread` | T2, T5 |
| P2 | `src/anyio/_backends/_asyncio.py` | override: wrapper setting the async library, `loop.call_soon_threadsafe`, closed loop → `RunFinishedError` (D1) | T2, T5 |
| P3 | `src/anyio/_backends/_trio.py` | override: `TrioToken.run_sync_soon`, `trio.RunFinishedError` → `RunFinishedError` (D1) | T2, T5 |

#### Block B2 — portal
writes: `src/anyio/from_thread.py`, `changelog.d/+portal-call-async.added.rst`, `changelog.d/+portal-future-cancel.fixed.rst`
after: B1

| id | file | change | test |
|---|---|---|---|
| P4 | `src/anyio/from_thread.py` | `_call_func.callback`: non-blocking cancel from another thread (D3) | T5 |
| P5 | `src/anyio/from_thread.py` | `_AsyncCallState`, `self._asynclib_name` in `__init__`, `_start_async_call`, `_run_async_call`, `call_async` with overloads and docstring (D2, D4); new imports `copy_context`, `checkpoint_if_cancelled`, `RunFinishedError`, `current_async_library`, `set_current_async_library` | T1, T2, T3, T4 |
| P6 | `changelog.d/+portal-call-async.added.rst` | `Added BlockingPortal.call_async() ...` | — |
| P7 | `changelog.d/+portal-future-cancel.fixed.rst` | `Fixed Future.cancel() of start_task_soon() blocking ...` | — |

#### Block B3 — tests
writes: `tests/test_from_thread.py`
after: none

| id | file | change | test |
|---|---|---|---|
| P8 | `tests/test_from_thread.py` | fixture `portal_in_thread` (4 params: asyncio/trio × `start_blocking_portal` / a thread running `anyio.run` with `async with BlockingPortal()`; teardown stops it with `suppress(RuntimeError)`), class `TestBlockingPortalCallAsync` with T1–T4, T5 in `TestBlockingPortal` | T1, T2, T3, T4, T5 |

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
| FR11 | P8 | T1, T2, T3, T4, T5 |

### Strings and data-test
| action | type | value |
|---|---|---|
| adds | string | `the caller of call_async() was cancelled` |

### Implications
Data flow: results, exceptions and the cancel request cross threads only through a `concurrent.futures.Future` and the
two `run_sync_soon_from_thread` wake-ups (D2). UI, validation, permission rules, migration/persistence: no implication.
Backend implications: one additive classmethod on `AsyncBackend` and both backends (`shared-logic`); one additive
public method (`api-contract`), no existing signature changes. Rollback: revert the five touched source/test files and
delete the two fragments; nothing persisted. Out of scope as in the spec (keyword arguments, task name, a portal
stopped during a call — only the defensive branch of D2, calls from a thread with no loop).

Risks:
- blockbuster rejects blocking calls inside event loops: the tests that block the portal loop on purpose (T3, T4, T5
  busy scenarios) use the existing `deactivate_blockbuster` fixture (as `test_from_async`, `tests/test_from_thread.py:812`);
  the library code takes the `Future` lock only briefly (blockbuster's lock predicate allows an uncontended acquire).
- the four caller backends × two portal backends × two portal kinds = 16 runs per test: every wait in the tests
  is ≤ 0.5 s, and every blocking wait has a timeout (`threading.Event.wait(5)`, `fail_after(10)`) so a regression fails
  instead of hanging (limit 20 s per test).
- Trio caller with Trio portal opened from async code deadlocks today (`#525`, `tests/test_from_thread.py:823`): the
  fixture is synchronous, so portals are started and stopped outside any running loop.

### Test plan
| ID | requirement | file | assertion | mutation |
|---|---|---|---|---|
| T1 | FR1, FR3, FR9, FR11 | `tests/test_from_thread.py::TestBlockingPortalCallAsync::test_results_and_errors` (new) | red if: on the base the stub raises `NotImplementedError`; it asserts: coroutine function, plain function, `lambda: coro()`, `partial` of a coroutine function return their value; `lambda: obj` returns `obj` (`is`); `None`; positional order kept; `CustomError` (user subclass with args and attribute) from a sync and an async target, `KeyError` from `{}.__getitem__`; `RuntimeError` and target not run when called through `portal.call_async(portal.call_async, f)` (portal thread) and on an `async with BlockingPortal()` of the caller's own loop; portal usable after each; last, the portal stopped via `to_thread.run_sync(portal.call, portal.stop)` → `RuntimeError` | — |
| T2 | FR2, FR4, FR5, FR11 | `tests/test_from_thread.py::TestBlockingPortalCallAsync::test_runs_in_portal_concurrently` (new) | red if: on the base the stub raises `NotImplementedError`; it asserts: target thread ≠ caller thread and the same for sync and async targets; inside an async target `sniffio.current_async_library()` is the portal backend, `move_on_after`, a task group, an `Event`, a shielded cancel scope and `to_thread.run_sync` work; a context variable set by the caller is seen by sync and async targets, the target's change is not seen afterwards; a target that polls until a caller-loop task sets a flag completes; 20 concurrent calls whose targets wait until all 20 run each return `(i, own cvar value)` within `fail_after(10)`; an asyncio caller thread, a Trio caller thread and a plain thread with `portal.call()` all complete at once on the same portal | — |
| T3 | FR6, FR11 | `tests/test_from_thread.py::TestBlockingPortalCallAsync::test_cancel_waits_for_target` (new) | red if: on the base the stub raises `NotImplementedError`; parametrized `slow_cleanup` (target sees the portal's cancellation, its 0.2 s shielded cleanup is over when the caller resumes, code after `await` not reached, `cancelled_caught`), `returns_value`, `cleanup_error` (caller raises `CustomError`), `fail_after` (`TimeoutError`), `already_cancelled` (target never reaches its end), `busy_portal` (sync target blocking the portal loop until a caller-loop task sets a `threading.Event`: the wait returns `True`, i.e. the caller loop ran); the portal is usable after each | `src/anyio/from_thread.py` · `call_async` · `if not abandon_on_cancel:` → `if False:` · red if: `AssertionError` |
| T4 | FR7, FR11 | `tests/test_from_thread.py::TestBlockingPortalCallAsync::test_abandon_on_cancel` (new) | red if: on the base the stub raises `NotImplementedError`; parametrized `slow_cleanup` (caller back in < 0.4 s with the cleanup not done; the cleanup then ends in the portal within 5 s, and its `CustomError` reaches nobody: no raise in the caller, portal usable, fixture teardown clean), `busy_portal` (caller back in < 1 s while the portal loop is blocked), `no_cancel` (results and exceptions as T1 with `abandon_on_cancel=True`) | — |
| T5 | FR8, FR11 | `tests/test_from_thread.py::TestBlockingPortal::test_start_task_soon_cancel_does_not_block` (new) | red if: `future.cancel()` of a `start_task_soon(target)` future (`target` is an async function that awaits `sleep(10)`, catches `get_cancelled_exc_class()`, sets a `threading.Event` `target_cancelled` and re-raises), called while a sync task blocks the portal loop for 1 s (released by a `threading.Timer`), takes ≥ 0.5 s: `AssertionError` on the measured time; red also if the target never sees the cancellation (e.g. D3's `run_sync_soon_from_thread` call replaced by a no-op): `AssertionError` on `target_cancelled.wait(5)`. Preconditions (so the cancel callback registered at `src/anyio/from_thread.py:262-265` exists and takes the other-thread branch `:253-258`): after `start_task_soon(target)` the test calls `portal.call(wait_all_tasks_blocked)` (as `tests/test_from_thread.py:529-531`) before starting the blocking task; the blocking sync task (started with `start_task_soon`) sets a `threading.Event` as its first action and the main thread waits on it (`wait(5)`, asserted `True`) before timing `future.cancel()`; also asserts `cancel()` is `True` and, after the blocking task is released, `target_cancelled.wait(5)` is `True` (a `CancelledError` from `future.result()` alone proves nothing: `Future.cancel()` sets the CANCELLED state before running callbacks) | — |

- EXISTING non-regression tests (not rows of the Test plan: they cannot be proven red on the base with stubs): `tests/test_from_thread.py` — `TestBlockingPortal::test_start_task_soon_cancel_later`, `test_start_task_soon_cancel_immediately`, `test_cancel_during_completion`, `test_cancel_portal_future`, `test_call_portal_from_event_loop_thread`, `test_call_stopped_portal` keep `start_task_soon()`, `call()` and the cancel of a waiting task as today — FR8, FR10; the whole module is the gate of the touched module.
- T1–T4 take `anyio_backend` (caller) and `portal_in_thread`; T3, T4 and T5 use `deactivate_blockbuster`.

### Plan review changelog
- Round 1 (L1 approved, L2 approved, L3 needs changes): tests/T5-callback-precondition (major) → T5 now calls `portal.call(wait_all_tasks_blocked)` and waits for the blocking task to start before timing `future.cancel()`.
- rifiutato: tests/T1-T4-red-without-stub — `plan-check.sh accept` lists `stub src/anyio/from_thread.py`: test-red writes the additive stub `call_async` raising `NotImplementedError`, which is the red on the base.
- Round 2 (delta needs changes, fresh eyes approved): tests/T5-task-really-cancelled (major) → T5's target sets `target_cancelled` on cancellation and the test asserts it; the vacuous `future.result()` check removed.
- Round 3: delta approved, fresh eyes approved (S2 APPROVA).
- Note for the implementer (minor, not applied): D2 step 6 — check `future.cancelled()` before `future.exception()` (the latter raises `CancelledError` on a cancelled future).
- Note (minor, not applied): T3 `returns_value` asserts no value reaches the caller and `cancelled_caught`; FR6's cancelled task group can be folded into a T3 parameter.
- Note (minor, not applied): the T3 counterproof goes red through `slow_cleanup` (`cleanup_error` fails with `DID NOT RAISE`).
- Note (minor, not applied): T4 `busy_portal` releases the blocked portal (event set after the timing, or a `threading.Timer`); T5's Timer starts after the blocking task has started; block longer than the threshold.
- Note (minor, not applied): T2 uses `pytest.importorskip("sniffio")` or anyio's `current_async_library()`; its thread joins go through `to_thread.run_sync` (or T2 uses `deactivate_blockbuster`); the three-thread sub-case may run for one caller backend only.
- Note (nit, not applied): the waits wording of the risks (T5 blocks 1 s; up to 16 runs, asyncio+eager is conditional); `#525` xfail is at `tests/test_from_thread.py:825`; asyncio stopped-but-not-closed loop silently accepts callbacks (docstring); cite `from_thread.py:303` as the start_soon-from-callback precedent.
- Metrica ciclo: giri=3 · R1=2/3 · delta=1/2 · gate=0/2 · rifiutati=1 · ricorrenze=0 · reintrodotti=0 · esito=approvato · livello=std · superfici=contratto-api,logica-condivisa · formato=2 · taglia=piena
- note (defensive deviation, 03-implement): defensive: lane 1: src/anyio/_backends/_asyncio.py run_sync_soon_from_thread except RuntimeError — RuntimeError mapped to RunFinishedError only when loop.is_closed(), otherwise re-raised — the closed-loop case the plan names is unchanged

## Implementation review
Review status: APPROVED
Feature status: IMPLEMENTED
Finalize: IMPLEMENTED — snapshot f305e8999631 — gates tests-anyio at the current key (evidence/020aa7ac1383…), counterproofs red on assertion · 2026-12-19T02:44:05Z
Requirement evidence (finalize.sh: requirement → test ID → result of VERIFY, evidence/020aa7ac1383)
| Requirement | Test IDs | Evidence |
|---|---|---|
| FR1 | tests/test_from_thread.py::TestBlockingPortalCallAsync::test_results_and_errors | not covered (no result: tests/test_from_thread.py::TestBlockingPortalCallAsync::test_results_and_errors) |
| FR2 | tests/test_from_thread.py::TestBlockingPortalCallAsync::test_runs_in_portal_concurrently | not covered (no result: tests/test_from_thread.py::TestBlockingPortalCallAsync::test_runs_in_portal_concurrently) |
| FR3 | tests/test_from_thread.py::TestBlockingPortalCallAsync::test_results_and_errors | not covered (no result: tests/test_from_thread.py::TestBlockingPortalCallAsync::test_results_and_errors) |
| FR4 | tests/test_from_thread.py::TestBlockingPortalCallAsync::test_runs_in_portal_concurrently | not covered (no result: tests/test_from_thread.py::TestBlockingPortalCallAsync::test_runs_in_portal_concurrently) |
| FR5 | tests/test_from_thread.py::TestBlockingPortalCallAsync::test_runs_in_portal_concurrently | not covered (no result: tests/test_from_thread.py::TestBlockingPortalCallAsync::test_runs_in_portal_concurrently) |
| FR6 | tests/test_from_thread.py::TestBlockingPortalCallAsync::test_cancel_waits_for_target; T3 | not covered (no result: tests/test_from_thread.py::TestBlockingPortalCallAsync::test_cancel_waits_for_target) |
| FR7 | tests/test_from_thread.py::TestBlockingPortalCallAsync::test_abandon_on_cancel | not covered (no result: tests/test_from_thread.py::TestBlockingPortalCallAsync::test_abandon_on_cancel) |
| FR8 | tests/test_from_thread.py::TestBlockingPortal::test_start_task_soon_cancel_does_not_block | not covered (no result: tests/test_from_thread.py::TestBlockingPortal::test_start_task_soon_cancel_does_not_block) |
| FR9 | tests/test_from_thread.py::TestBlockingPortalCallAsync::test_results_and_errors | not covered (no result: tests/test_from_thread.py::TestBlockingPortalCallAsync::test_results_and_errors) |
| FR10 | tests/test_from_thread.py::TestBlockingPortal::test_start_task_soon_cancel_later; tests/test_from_thread.py::TestBlockingPortal::test_start_task_soon_cancel_immediately; tests/test_from_thread.py::TestBlockingPortal::test_cancel_during_completion; tests/test_from_thread.py::TestBlockingPortal::test_cancel_portal_future; tests/test_from_thread.py::TestBlockingPortal::test_call_portal_from_event_loop_thread; tests/test_from_thread.py::TestBlockingPortal::test_call_stopped_portal | not covered (no result: tests/test_from_thread.py::TestBlockingPortal::test_start_task_soon_cancel_later; tests/test_from_thread.py::TestBlockingPortal::test_start_task_soon_cancel_immediately; tests/test_from_thread.py::TestBlockingPortal::test_cancel_during_completion; tests/test_from_thread.py::TestBlockingPortal::test_cancel_portal_future; tests/test_from_thread.py::TestBlockingPortal::test_call_portal_from_event_loop_thread; tests/test_from_thread.py::TestBlockingPortal::test_call_stopped_portal) |
| FR11 | tests/test_from_thread.py::TestBlockingPortalCallAsync::test_results_and_errors; tests/test_from_thread.py::TestBlockingPortalCallAsync::test_runs_in_portal_concurrently; tests/test_from_thread.py::TestBlockingPortalCallAsync::test_cancel_waits_for_target; tests/test_from_thread.py::TestBlockingPortalCallAsync::test_abandon_on_cancel; tests/test_from_thread.py::TestBlockingPortal::test_start_task_soon_cancel_does_not_block | not covered (no result: tests/test_from_thread.py::TestBlockingPortalCallAsync::test_results_and_errors; tests/test_from_thread.py::TestBlockingPortalCallAsync::test_runs_in_portal_concurrently; tests/test_from_thread.py::TestBlockingPortalCallAsync::test_cancel_waits_for_target; tests/test_from_thread.py::TestBlockingPortalCallAsync::test_abandon_on_cancel; tests/test_from_thread.py::TestBlockingPortal::test_start_task_soon_cancel_does_not_block) |
Verification: VERIFIED (finalize.sh: gates tests-anyio at the current key (evidence/020aa7ac1383…), counterproofs red on assertion)
Review basis: SPEC+PLAN
Reviewed snapshot: base 689a446f92ea · tree 6a2747014e77 · fingerprint 765881181d53 · 7 paths
<details><summary>Manifest (7 paths)</summary>

Scope:
changelog.d/+portal-call-async.added.rst
changelog.d/+portal-future-cancel.fixed.rst
src/anyio/_backends/_asyncio.py
src/anyio/_backends/_trio.py
src/anyio/abc/_eventloop.py
src/anyio/from_thread.py
tests/test_from_thread.py

Excluded:
</details>

Reviewed contract: spec b125ffa1dec9 · plan c4a2ecbf64f4
Review rounds: 1/3 · post-approval NEEDS_CHANGES: 0/1

### Evidence
| Gate | Req. | Command / check | Result | Evidence |
|---|---|---|---|---|
| tests of the touched module (std) | yes | gates.sh tests (driver) — tests/test_from_thread.py | VERIFY (driver, in parallelo) | driver (evidence/) |
| plan: counterproof T3 on src/anyio/from_thread.py `call_async` | yes | counterproof T3 (driver, mutations.json) | VERIFY (driver, in parallelo) | driver (counterproof/T3.json) |
| static review | yes | maat:implementation-reviewer, round 1 | APPROVED | 0 blocker / 0 major |

### Findings
| key | severity | state |
|---|---|---|
| backend/run_sync_soon token fallback inconsistent@run_sync_soon_from_thread | nit | OPEN |
| tests/FR6 cancelled task group untested@test_cancel_waits_for_target | minor | OPEN |

Defensive deviation judged (03-implement, `src/anyio/_backends/_asyncio.py` `run_sync_soon_from_thread` `except RuntimeError`): purely defensive. `call_soon_threadsafe` raises `RuntimeError` only on a closed loop, and that case still maps to `RunFinishedError`. No finding.

Optional suggestions, not applied:
- nit: `src/anyio/_backends/_asyncio.py` `run_sync_soon_from_thread` falls back to `threadlocals.current_token` when `token` is falsy, while the Trio override assumes a token is given. Every caller passes one. Either drop the fallback or document `token` as required in the abc docstring.
- minor: FR6's "cancelled task group" edge case is not its own T3 parameter. The plan already noted this and did not apply it.
