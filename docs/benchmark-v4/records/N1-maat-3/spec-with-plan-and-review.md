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
Approved basis: spec b125ffa1dec9 · plan 41c487a8fc1c · tests 967defa8f4ec
Size request: full — cross-thread cancellation between two event loops of possibly different backends

### Decisions
**D1 — Objective and current behaviour.** `BlockingPortal` (`src/anyio/from_thread.py:187`) has only blocking entry
points: `call()` (`:325`) waits on `start_task_soon(...).result()`, and `start_task_soon()` itself blocks until the
portal loop has run `task_group.start_soon` (`_spawn_task_from_thread`, `:303`, uses the blocking `run_sync(...,
token=...)`). From a Trio loop to a Trio portal the blocking path does not even work: `trio.from_thread.run_sync`
raises `RuntimeError: this is a blocking function; call it from a thread` (probe run during planning, all four pairs:
asyncio/trio caller × asyncio/trio portal). Cancelling the future of `start_task_soon()` runs the done-callback of
`_call_func` (`:251-258`) in the cancelling thread, which calls the blocking `run_sync(scope.cancel, ...,
token=self._token)`: that is the FR8 defect.

**D2 — One non-blocking primitive per backend.** New classmethod of `AsyncBackend` (`src/anyio/abc/_eventloop.py`,
next to `run_sync_from_thread`, `:230`), abstract like its siblings:
`run_sync_soon_from_thread(cls, func, args, token, context=None) -> None` — schedules `func(*args)` in the event loop
identified by the native `token` and returns at once, never waiting for that loop; raises `RunFinishedError` when the
loop is closed or its run has finished. Callable from any thread, including a thread that runs another event loop of
either backend.
- asyncio (`_backends/_asyncio.py`, after `run_sync_from_thread`, `:2829`): `loop.is_closed()` → `RunFinishedError`;
  otherwise `loop.call_soon_threadsafe(wrapper, context=context)`, a `RuntimeError` of a loop closed meanwhile →
  `RunFinishedError`. `wrapper` calls `set_current_async_library("asyncio")` and then `func(*args)` (a raw loop
  callback has no current task, so sniffio would not detect asyncio and `CancelScope()` / `start_soon` would raise
  `NoEventLoopError` — measured in the planning probe). With `context` given, the callback runs inside it.
- Trio (`_backends/_trio.py`, after `run_sync_from_thread`, `:1191`): `token.run_sync_soon(context.run, func, *args)`
  when `context` is given, else `token.run_sync_soon(func, *args)`; `trio.RunFinishedError` → `RunFinishedError`.
  Trio's thread-local sniffio name already says `trio` in its loop thread.
A callback scheduled this way must never raise (in Trio an exception of a `run_sync_soon` callback crashes the run):
every callback the portal schedules catches its own errors (D3, D5).

| input | output |
|---|---|
| asyncio loop running, any thread | `func(*args)` queued, returns `None` immediately |
| asyncio loop closed | `RunFinishedError`, nothing queued |
| Trio run finished | `RunFinishedError` |
| loop busy in synchronous code | still returns immediately; `func` runs when the loop gets control |

**D3 — The call object.** Private class `_AsyncPortalCall` in `from_thread.py`, one per `call_async()` call. Fields:
`func`, `args`, the caller's `EventLoopToken` (`current_token()` taken in the caller), `done_event` (an anyio `Event`
created in the caller's loop), `scope: CancelScope | None`, `cancel_requested: bool`, and the outcome (`retval`,
`exception: BaseException | None`, `cancelled: bool`). Methods, each running where stated:
- `start(task_group)` — portal loop, scheduled by the caller with the caller's context copy (D4): calls
  `task_group.start_soon(self.run)`; any `BaseException` of it (task group already closed) becomes the outcome
  `exception` and the caller is signalled; never raises.
- `async run()` — the target task, in the portal's task group, so it is a real task of the portal's backend (FR2): if
  `cancel_requested` is already set it does not call `func` and records `cancelled`; otherwise inside
  `with CancelScope() as scope` (stored in `self.scope`) it calls `func(*args)` and awaits the result when it is
  awaitable (`inspect.isawaitable`, as `_call_func` does). After the scope: `cancelled` if `scope.cancelled_caught`,
  else `retval` is the very object returned. An exception of the target is stored in `exception` (the same object, no
  copy); an `Exception` is not re-raised in the portal (it must not be reported as an error of the portal, FR7), a
  non-`Exception` `BaseException` is re-raised after storing it, as `_call_func` does today. A cancellation from outside
  the scope (portal shutdown, out of scope) records `cancelled` and is re-raised. `finally`: `self.scope = None`,
  then signal the caller.
- `cancel_target()` — portal loop: `cancel_requested = True`; if `scope` is not `None`, `scope.cancel("the calling task
  was cancelled")`. Runs in the portal thread like `start` and `run`, so it needs no lock; after the target ended it is
  a no-op (`scope` is `None`).
- signalling the caller — from the portal thread: `caller_token.backend_class.run_sync_soon_from_thread(done_event.set,
  (), caller_token.native_token)`; `RunFinishedError` (the caller's loop is gone, an abandoned call) is ignored (tested by T4).
Writes of the outcome happen before the scheduling of `done_event.set`, in the same thread, so the caller reads a
complete outcome once the event is set.

**D4 — `call_async()`.** `async def call_async(self, func, *args, abandon_on_cancel: bool = False) -> T_Retval` on
`BlockingPortal`, with two `@overload`s like `call()` (awaitable result / plain result) and a docstring listing
`RuntimeError` (portal not running, or called from the portal's event loop thread), the target's own exceptions, the
cancellation exception of the caller's backend, and `.. versionadded:: 4.16.0` (the next minor after `4.15.1`, the
latest release in `docs/versionhistory.rst`). Order:
1. `self._check_running()` (`:214`: not running → `RuntimeError("This portal is not running")`; from the portal loop
   thread → `RuntimeError("This method cannot be called from the event loop thread")`) — FR9, before anything runs.
2. `await checkpoint_if_cancelled()` (`anyio.lowlevel`): an already cancelled caller raises here and the target is
   never scheduled (FR6 edge case).
3. Build the call; `context = copy_context()`; `context.run(set_current_async_library, None)` so the caller's sniffio
   override never leaks into the portal; schedule `call.start` with `context=context` through the portal backend's
   `run_sync_soon_from_thread` (`self._token`); a `RunFinishedError` → `RuntimeError("This portal is not running")`.
   The task spawned by `start_soon` copies that context, so the target sees the caller's context variables and its
   changes stay in its copy (FR4); each call takes its own copy, so concurrent calls see their own task's values.
4. `await call.done_event.wait()`; then the outcome: `exception` → raised; `cancelled` with no caller cancellation
   (only a portal shutdown can do it, out of scope) → `concurrent.futures.CancelledError`, as `portal.call()` raises
   for a cancelled future; else `retval`.
5. On the caller's cancellation (`except get_cancelled_exc_class()` around the wait): schedule `call.cancel_target`
   (written exactly `call.cancel_target,` once in the file, the mutation of T3) through the portal backend's
   `run_sync_soon_from_thread`, ignoring `RunFinishedError`; it never waits for the portal loop (FR6 busy-loop edge,
   FR7).
   - `abandon_on_cancel=True` → re-raise the cancellation at once; the target's later outcome is stored on the call
     object nobody reads (FR7).
   - default → `with CancelScope(shield=True): await call.done_event.wait()` (the caller's loop keeps running its other
     tasks meanwhile); then, if `exception` is set (an error of the target's cleanup), raise it in place of the
     cancellation, from outside the `except` block so its `__context__` is not overwritten; otherwise re-raise the
     caller's cancellation (so `move_on_after` catches it and `fail_after` raises `TimeoutError`).

| input | output |
|---|---|
| `call_async(f, "a", "b", "c")`, `async def f(*a): return "-".join(a)` | `"a-b-c"` |
| `call_async(lambda: coro())` / `functools.partial(corofunc, 1)` | the coroutine's result |
| `call_async(dict().__getitem__, "x")` | `KeyError('x')` in the caller |
| target returns `obj` | `obj` itself (`is`) |
| caller cancelled, target cleanup raises `ValueError` | `ValueError` in the caller |
| caller cancelled, target catches cancellation and returns 1 | caller's cancellation continues |
| `fail_after(0.1)` around a call whose target sleeps | `TimeoutError` |
| caller cancelled, `abandon_on_cancel=True`, cleanup sleeps 1 s | caller back before the cleanup ends |
| portal stopped | `RuntimeError("This portal is not running")`, `func` not called |
| called from a task of the portal loop | `RuntimeError("This method cannot be called from the event loop thread")` |

**D5 — FR8 fix in `_call_func`.** In `callback` (`from_thread.py:251`), the branch for a cancel coming from another
thread replaces the blocking `run_sync(scope.cancel, ..., token=self._token)` with
`self._token.backend_class.run_sync_soon_from_thread(scope.cancel, ("the future was cancelled",),
self._token.native_token)`, ignoring `RunFinishedError`; the scope is read once into a local and the callback returns
when it is `None` (the task already ended: today an `AttributeError` logged by `concurrent.futures`). A scope cancelled
after it exited is a no-op on both backends (asyncio: `_host_task` is reset at exit, `_backends/_asyncio.py:568`, and
`cancel()` delivers only when it is set, `:704`). `Future.cancel()` keeps returning `True` and the future is
`CANCELLED` at once (unchanged `concurrent.futures` behaviour); the same-thread branch is unchanged.

**D6 — Areas with nothing else to say.** UI: no implication. Persistence, migrations, permission rules, validation
rules: no implication. Data flow: values cross threads by reference inside the call object (D3). Rollback: revert the
five files; no state is written. Documentation page and changelog fragment: not part of this plan (optional per the
spec; the fragment needs a PR number that does not exist yet). Keyword arguments for `func`, task name, a
`start_task()` equivalent, calls in progress when the portal stops, callers without an event loop: out of scope (spec).

**D7 — Risks.** (a) asyncio: catching the caller's `CancelledError`, waiting shielded and raising another exception
must leave anyio's cancel scope bookkeeping consistent (uncancel counts on 3.11+, eager tasks): covered by T3 on every
asyncio variant. (b) A callback that raises inside a Trio `run_sync_soon` crashes the run: every scheduled callback
(D3, D5) catches its errors. (c) `abc.AsyncBackend` gains an abstract method: the only subclasses are the two
in-tree backends (`_asyncio.py:2588`, `_trio.py:1078`).

### Touched files
- `src/anyio/abc/_eventloop.py`
- `src/anyio/_backends/_asyncio.py`
- `src/anyio/_backends/_trio.py`
- `src/anyio/from_thread.py`
- `tests/test_from_thread.py`

### Steps
#### Block B1 — backends
writes: `src/anyio/abc/_eventloop.py`, `src/anyio/_backends/_asyncio.py`, `src/anyio/_backends/_trio.py`
after: none

| id | file | change | test |
|---|---|---|---|
| P1 | `src/anyio/abc/_eventloop.py` | abstract classmethod `run_sync_soon_from_thread(func, args, token, context=None)` with docstring (D2) | T2 |
| P2 | `src/anyio/_backends/_asyncio.py` | `run_sync_soon_from_thread()`: `call_soon_threadsafe(wrapper, context=context)`, sniffio set in `wrapper`, closed loop → `RunFinishedError` (D2) | T2 |
| P3 | `src/anyio/_backends/_trio.py` | `run_sync_soon_from_thread()`: `TrioToken.run_sync_soon`, `context.run` when given, `trio.RunFinishedError` → `RunFinishedError` (D2) | T2 |

#### Block B2 — portal
writes: `src/anyio/from_thread.py`
after: B1

| id | file | change | test |
|---|---|---|---|
| P4 | `src/anyio/from_thread.py` | private class `_AsyncPortalCall` with `start`, `run`, `cancel_target`, caller signalling (D3) | T1, T2, T3, T4 |
| P5 | `src/anyio/from_thread.py` | `BlockingPortal.call_async()` with overloads and docstring, steps 1–5 of D4 | T1, T2, T3, T4 |
| P6 | `src/anyio/from_thread.py` | `_call_func.callback`: non-blocking cancel through `run_sync_soon_from_thread`, `None` scope guard (D5) | T5 |

#### Block B3 — tests
writes: `tests/test_from_thread.py`
after: B2

| id | file | change | test |
|---|---|---|---|
| P7 | `tests/test_from_thread.py` | new class `TestBlockingPortalCallAsync`, a `portal_backend_name` parametrization over `get_available_backends()`, a helper that runs a portal in a thread (`start_blocking_portal`, or `anyio.run` of `async with BlockingPortal()`), and T1 | T1 |
| P8 | `tests/test_from_thread.py` | T2 | T2 |
| P9 | `tests/test_from_thread.py` | T3 | T3 |
| P10 | `tests/test_from_thread.py` | T4 | T4 |
| P11 | `tests/test_from_thread.py` | T5 | T5 |

### Requirement traceability
| Req | Plan steps | Verification |
|---|---|---|
| FR1 | P4, P5, P7 | T1 |
| FR2 | P1, P2, P3, P4, P8 | T2 |
| FR3 | P4, P5, P7 | T1 |
| FR4 | P5, P8 | T2 |
| FR5 | P2, P3, P5, P8 | T2 |
| FR6 | P4, P5, P9 | T3 |
| FR7 | P4, P5, P10 | T4 |
| FR8 | P1, P2, P3, P6, P11 | T5 |
| FR9 | P5, P7 | T1 |
| FR10 | P1, P6 | not verifiable by a test (invariance, cannot be proven red): covered by the existing test `tests/test_from_thread.py` |
| FR11 | P7, P8, P9, P10, P11 | T1, T2, T3, T4, T5 |

### Strings and data-test
| action | type | value |
|---|---|---|
| adds | string | `the calling task was cancelled` |

### Test plan
All five cases are **sync** tests of `TestBlockingPortalCallAsync`, parametrized by the `anyio_backend` fixture (the
caller's backend: asyncio, asyncio+uvloop, asyncio+eager, trio) and by `portal_backend_name`: the caller's loop runs
with `anyio.run(..., backend=anyio_backend_name, backend_options=anyio_backend_options)` in the test thread, the portal
in its own thread (an async test cannot open a Trio portal from a Trio loop: `test_from_async[trio-trio]` is xfail
#525). Cases that block the portal's loop on purpose (T3, T4, T5) use the `deactivate_blockbuster` fixture; T1 and T2
keep blockbuster on, so a blocking call in `call_async()` in the caller's loop fails them. Every wait in a test is
bounded (well under the 20 s limit), so a missing cancellation fails an assertion instead of hanging.

| ID | requirement | file | assertion | mutation |
|---|---|---|---|---|
| T1 | FR1, FR3, FR9, FR11 | `tests/test_from_thread.py::TestBlockingPortalCallAsync::test_results_exceptions_and_misuse` (new) | parametrized also on the portal kind (`start_blocking_portal` / `async with BlockingPortal()` in a thread): coroutine function with three positional args in order, plain function, `lambda` returning a coroutine, `functools.partial` of a coroutine function, identity of the returned object, `None`; a user exception subclass with an attribute (same object), `{}.__getitem__` → `KeyError`, portal usable after; `RuntimeError` from a stopped portal and from a task of the portal loop (`portal.call` of a coroutine that calls `call_async`), with `func` not called. red if: `assert None == 'a-b-c'` (first assertion: the result of the three-argument coroutine call) | — |
| T2 | FR2, FR4, FR5, FR11 | `tests/test_from_thread.py::TestBlockingPortalCallAsync::test_portal_task_context_and_concurrency` (new) | the target runs in the portal thread, `sniffio.current_async_library()` is the portal backend, `move_on_after`, a task group, an `Event` and `to_thread.run_sync` work inside it; a context variable set by the caller is seen by a sync and an async target, a change by the target is not seen by the caller; 20 concurrent calls whose targets wait until all 20 run, each with its own result and its own context value; a target that ends only when another caller task acts; a second caller loop of the other backend in another thread and a plain thread using `portal.call()` on the same portal at the same time. red if: `target did not run in the portal thread` (first assertion) | — |
| T3 | FR6, FR11 | `tests/test_from_thread.py::TestBlockingPortalCallAsync::test_cancel_waits_for_target` (new) | `move_on_after` around a call whose target sleeps (bounded): the target receives the portal backend's cancellation and its `finally` runs, the code after the `await` is not reached; a shielded cleanup that waits: the caller resumes only after it; a cleanup raising `ValueError` → `ValueError` in the caller; a target catching the cancellation and returning → cancellation continues; `fail_after` → `TimeoutError`; an already cancelled caller → target never runs to the end; a portal loop blocked by sync code when the caller is cancelled → another task of the caller's loop keeps running while it waits; portal usable after. red if: `target was not cancelled` (first assertion) | `src/anyio/from_thread.py` · `BlockingPortal.call_async` · `call.cancel_target,` → `(lambda: None),` · red if: `target was not cancelled` |
| T4 | FR7, FR11 | `tests/test_from_thread.py::TestBlockingPortalCallAsync::test_abandon_on_cancel` (new) | `abandon_on_cancel=True`: with a cleanup that waits (bounded) the caller is back before the cleanup ends and the cleanup still finishes in the portal; with the portal loop blocked by sync code the caller is back without waiting for it; a cleanup error is not raised in the caller nor by the portal afterwards; after an abandoned cancel the caller's `anyio.run(...)` returns while the cleanup still waits on a test-controlled `threading.Event`, then the test sets it, waits (bounded) until the cleanup has finished, and the portal still serves a `portal.call(...)` and exiting the portal's context raises nothing; without cancellation results and exceptions as in T1. red if: `the target cleanup did not run to its end` (first assertion) | — |
| T5 | FR8, FR11 | `tests/test_from_thread.py::TestBlockingPortalCallAsync::test_future_cancel_does_not_block` (new) | from the test thread, `future.cancel()` on a `start_task_soon()` future while the portal loop is blocked by sync code returns `True` in well under the blocking time, the task is cancelled once the loop is free and the future ends cancelled; `cancel()` on a future whose task waits normally still cancels it. red if: `future.cancel() blocked` (first assertion) | — |

- Stub for test-red: `BlockingPortal.call_async` in `src/anyio/from_thread.py` as an `async` method with the final
  signature that returns `None` without calling `func`; T5 needs no stub (it fails on the current blocking cancel).
- EXISTING non-regression tests (not rows of the Test plan: they cannot be proven red on the base with stubs):
  `tests/test_from_thread.py` (whole module, the gate of the touched module: `call()`, `start_task_soon()` and its
  cancellation tests `test_start_task_soon_cancel_later` / `_cancel_immediately` / `test_cancel_portal_future`,
  `start_task()`, `from_thread.run()`) — FR10.

### Plan review changelog
- round 1 (L1 APPROVED, L2 APPROVED, L3 NEEDS_CHANGES): tests/T4 abandoned caller loop gone (`_AsyncPortalCall` caller signalling) → T4 now covers a caller loop that has ended before the abandoned cleanup finishes, and the portal stays usable (D3 names T4).
- rifiutato: tests/T1-T4 red needs stub in existing file (`BlockingPortal.call_async`) — autore.md, Plan format 2: a new symbol on an existing type gets an additive stub in that touched file, written by test-red; an AttributeError red would be a missing-symbol red, which lint2 refuses.
- round 2 (delta APPROVED, fresh eyes APPROVED): S2 approves on plan fingerprint fc57ec16e78c.
- note (minor, L1/L2): `AsyncBackend` is publicly exported and backend classes are never instantiated, so `@abstractmethod` is not enforced; a third-party backend without `run_sync_soon_from_thread` would make `call_async()` hang: the implementer may give the base body a `raise NotImplementedError`.
- note (minor, L1): AC2 (whole suite within 700 s) is checked by the driver's suite run; about 48 new parametrized runs.
- note (nit, L1): D3 re-raising a non-`Exception` `BaseException` in the portal even for an abandoned call is intended (mirrors `_call_func`).
- note (minor, L3): T5 can be parametrized by the portal backend only (like `test_start_task_soon_cancel_later`), and its second half overlaps the existing cancel tests.
- note (minor, L3/fresh eyes): blockbuster does not watch Trio callers, `anyio._backends._asyncio`, or lock waits; the caller-not-blocked guard is T2's behaviour (a target ending only when another caller task acts, the 20-call rendezvous).
- note (minor, L3): sniffio is not a dependency: use `anyio._core._eventloop.current_async_library()` or `pytest.importorskip("sniffio")` in T2.
- note (minor, L3): T3 bundles several timed scenarios × 8 parametrizations: keep their bounds well under the 20 s per-test limit.
- note (minor, delta): in T4 the cleanup's wait on the test's `threading.Event` must be shielded (`to_thread.run_sync` inside `CancelScope(shield=True)`) or synchronous with blockbuster off, or the scenario never happens.
- note (minor, fresh eyes): FR6's «a cancelled task group» may be one sub-assertion of T3 (`tg.cancel_scope.cancel()` from a sibling task).
- note (nit, fresh eyes): D7(b) wording: `done_event.set` and `scope.cancel` are scheduled unwrapped because they do not raise.
Metrica ciclo: giri=2 · R1=2/3 · delta=0/1 · gate=0/1 · rifiutati=1 · ricorrenze=0 · reintrodotti=0 · esito=approvato · livello=std · superfici=contratto-api,logica-condivisa · formato=2 · taglia=piena

## Implementation review
Review status: APPROVED
Feature status: IMPLEMENTED
Finalize: IMPLEMENTED — snapshot 5371257fc68f — gates tests-anyio at the current key (evidence/59e2bd66c335…), counterproofs red on assertion · 2026-12-20T09:17:55Z
Requirement evidence (finalize.sh: requirement → test ID → result of VERIFY, evidence/59e2bd66c335)
| Requirement | Test IDs | Evidence |
|---|---|---|
| FR1 | tests/test_from_thread.py::TestBlockingPortalCallAsync::test_results_exceptions_and_misuse | not covered (no result: tests/test_from_thread.py::TestBlockingPortalCallAsync::test_results_exceptions_and_misuse) |
| FR2 | tests/test_from_thread.py::TestBlockingPortalCallAsync::test_portal_task_context_and_concurrency | not covered (no result: tests/test_from_thread.py::TestBlockingPortalCallAsync::test_portal_task_context_and_concurrency) |
| FR3 | tests/test_from_thread.py::TestBlockingPortalCallAsync::test_results_exceptions_and_misuse | not covered (no result: tests/test_from_thread.py::TestBlockingPortalCallAsync::test_results_exceptions_and_misuse) |
| FR4 | tests/test_from_thread.py::TestBlockingPortalCallAsync::test_portal_task_context_and_concurrency | not covered (no result: tests/test_from_thread.py::TestBlockingPortalCallAsync::test_portal_task_context_and_concurrency) |
| FR5 | tests/test_from_thread.py::TestBlockingPortalCallAsync::test_portal_task_context_and_concurrency | not covered (no result: tests/test_from_thread.py::TestBlockingPortalCallAsync::test_portal_task_context_and_concurrency) |
| FR6 | tests/test_from_thread.py::TestBlockingPortalCallAsync::test_cancel_waits_for_target; T3 | not covered (no result: tests/test_from_thread.py::TestBlockingPortalCallAsync::test_cancel_waits_for_target) |
| FR7 | tests/test_from_thread.py::TestBlockingPortalCallAsync::test_abandon_on_cancel | not covered (no result: tests/test_from_thread.py::TestBlockingPortalCallAsync::test_abandon_on_cancel) |
| FR8 | tests/test_from_thread.py::TestBlockingPortalCallAsync::test_future_cancel_does_not_block | not covered (no result: tests/test_from_thread.py::TestBlockingPortalCallAsync::test_future_cancel_does_not_block) |
| FR9 | tests/test_from_thread.py::TestBlockingPortalCallAsync::test_results_exceptions_and_misuse | not covered (no result: tests/test_from_thread.py::TestBlockingPortalCallAsync::test_results_exceptions_and_misuse) |
| FR10 | tests/test_from_thread.py | not covered (no result: tests/test_from_thread.py) |
| FR11 | tests/test_from_thread.py::TestBlockingPortalCallAsync::test_results_exceptions_and_misuse; tests/test_from_thread.py::TestBlockingPortalCallAsync::test_portal_task_context_and_concurrency; tests/test_from_thread.py::TestBlockingPortalCallAsync::test_cancel_waits_for_target; tests/test_from_thread.py::TestBlockingPortalCallAsync::test_abandon_on_cancel; tests/test_from_thread.py::TestBlockingPortalCallAsync::test_future_cancel_does_not_block | not covered (no result: tests/test_from_thread.py::TestBlockingPortalCallAsync::test_results_exceptions_and_misuse; tests/test_from_thread.py::TestBlockingPortalCallAsync::test_portal_task_context_and_concurrency; tests/test_from_thread.py::TestBlockingPortalCallAsync::test_cancel_waits_for_target; tests/test_from_thread.py::TestBlockingPortalCallAsync::test_abandon_on_cancel; tests/test_from_thread.py::TestBlockingPortalCallAsync::test_future_cancel_does_not_block) |
Verification: VERIFIED (finalize.sh: gates tests-anyio at the current key (evidence/59e2bd66c335…), counterproofs red on assertion)
Review basis: SPEC+PLAN
Reviewed snapshot: base 689a446f92ea · tree 8fcc29125655 · fingerprint 77e17b3ee26e · 5 paths
Reviewed contract: spec b125ffa1dec9 · plan 41c487a8fc1c
Review rounds: 1/3 · post-approval NEEDS_CHANGES: 0/1

<details><summary>Manifest (5 paths)</summary>

Scope:
src/anyio/_backends/_asyncio.py
src/anyio/_backends/_trio.py
src/anyio/abc/_eventloop.py
src/anyio/from_thread.py
tests/test_from_thread.py

Excluded:
</details>

| Gate | Req. | Command / check | Result | Evidence |
|---|---|---|---|---|
| tests of the touched module (std) | yes | gates.sh tests (driver) on touched.txt | VERIFY (driver, in parallelo) | driver (evidence) |
| plan: counterproof T3 on from_thread.py (`call.cancel_target,` → `(lambda: None),`) | yes | counterproof T3 (driver) | VERIFY (driver, in parallelo) | driver (counterproof/T3.json) |

| Key | Severity | State |
|---|---|---|
| code/unreachable none-scope guard in callback@BlockingPortal._call_func | nit | OPEN |
| tests/no cancelled-task-group sub-case@test_cancel_waits_for_target | minor | OPEN |
| tests/entered.wait result not asserted@test_future_cancel_does_not_block | minor | OPEN |

Blocking findings: none.

Optional findings (suggestions, not applied):
- nit — `src/anyio/from_thread.py:337`: the `cancel_scope is None` guard in `_call_func.callback` is unreachable, because the callback is registered only inside `with CancelScope() as scope`. The plan prescribed it (D5); it is purely defensive.
- minor — `tests/test_from_thread.py` T3: FR6's «cancelled task group» form is not asserted while the call is in progress. The plan notes allow leaving it out.
- minor — `tests/test_from_thread.py` T5: `entered.wait(5)` is not asserted, so the timing assertion could pass for the wrong reason.
