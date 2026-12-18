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
