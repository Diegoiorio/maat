judge instructions: Judge a test deviation of test-red. Answer with two lines: «Deviation verdict: ACCEPT | STOP — <reason>» and «Requirements still covered: <requirement IDs>». ACCEPT only if the change touches data, fixtures, internal names or the organization of the tests, never an assertion, a requirement, a file or a test name, and the assertion still proves every requirement of the row. If the prompt has a `diff file:` line, read that file whole with Read before judging; it is the diff of the test file. The `other row:` lines are other planned tests of the same file: their changes in the diff are planned and are not part of this deviation; judge only the change of the test row, and STOP if a change outside the scope of the other rows touches an assertion.
test row: | T1 | FR1, FR3, FR9, FR11 | `tests/test_from_thread.py::TestCallAsync::test_results_exceptions_and_usage_errors` (new) | first `assert await portal.call_async(async_add, 1, 2) == 3`, then: plain function, `lambda: coro()`, `functools.partial` of a coroutine function, identity of the returned object, `None`, argument order; user exception subclass with attributes and `{}.__getitem__` `KeyError` raised in the caller, next call works; `RuntimeError` after the portal is stopped (`portal.call(portal.stop)` in a second portal) and from a task of the portal's loop (`portal.call` of an async function awaiting `portal.call_async`), portal usable after. red if: `assert None == 3` | — |
trace row: | FR1 | P5 | T1 |
trace row: | FR3 | P5 | T1 |
trace row: | FR9 | P5 | T1 |
trace row: | FR11 | P6 | T1, T2, T3, T4, T5 |
other row: | T2 | FR2, FR4, FR5, FR11 | `tests/test_from_thread.py::TestCallAsync::test_runs_in_portal_with_context_and_concurrency` (new) | first `assert await portal.call_async(where) == (portal_thread_id, anyio_backend_name)` (`where` returns `threading.get_ident()` and `current_async_library()`, sync and coroutine); in the target `sleep`, a task group, `Event`, `move_on_after`, `to_thread.run_sync` work; a context variable set by the caller is seen, the target's change is not seen after, concurrent caller tasks see their own values; a target waiting for an `Event` set by another task of the caller's loop through `call_async`; 20 concurrent calls whose targets wait until all 20 run, each its own result; two caller loops (asyncio and trio threads) and a plain thread with `portal.call()` at once. red if: `assert None == (` | — |
other row: | T3 | FR6, FR11 | `tests/test_from_thread.py::TestCallAsync::test_cancel_waits_for_target` (new) | main scenario first: the target records `started`, waits `sleep(math.inf)` under `move_on_after(5)` (then records `not cancelled`), on cancellation records `cancelled`, a shielded `sleep(0.2)` cleanup, records `cleanup done`, re-raises; the caller task is cancelled once `started` is seen; `assert events == ["started", "cancelled", "cleanup done"]`, code after the `await` not reached, cleanup over before the caller resumes; then: cleanup raising `ValueError` → `ValueError` in the caller; target catching and returning a value → `fail_after` raises `TimeoutError`; caller already cancelled → cancellation raised, target never ran to its end; caller cancelled while the portal loop spins → the caller's other task keeps ticking meanwhile; portal usable after. red if: `the target never started` | `src/anyio/from_thread.py` · `call_async` · `target_scope.cancel("the caller was cancelled")` → `pass` · red if: `'not cancelled'` |
other row: | T4 | FR7, FR11 | `tests/test_from_thread.py::TestCallAsync::test_abandon_on_cancel` (new) | `abandon_on_cancel=True`, target cleanup shielded `sleep(1)` then sets a `threading.Event`: the caller is back in < 0.5 s with the event not set, the event is set within 5 s afterwards; same with the portal loop spinning; a cleanup raising `ValueError` is not raised anywhere (the portal context exits cleanly); without cancellation results and exceptions as in T1. red if: `the target never started` | — |
other row: | T5 | FR8, FR11 | `tests/test_from_thread.py::TestBlockingPortal::test_start_task_soon_cancel_while_busy` (new) | a task of `start_task_soon(wait_cancelled)` (an async function awaiting `sleep(10)` that, in `except get_cancelled_exc_class():`, sets a `threading.Event` `task_cancelled` and re-raises), `portal.call(wait_all_tasks_blocked)`, then a sync task sets a `threading.Event` `spinning` and then spins the portal loop until a `threading.Timer(2, release.set)` fires; the test thread does `assert spinning.wait(5)` before `future.cancel()`; only then `future.cancel()` returns `True` in < 1 s (`assert elapsed < 1, "future.cancel() blocked"`); `future.cancelled()` is true; after the release `assert task_cancelled.wait(5), "task not cancelled"`. red if: `future.cancel() blocked` | `src/anyio/from_thread.py` · `_call_func` · `pending_scope.cancel("the future was cancelled")` → `pass` · red if: `task not cancelled` |
test file: tests/test_from_thread.py
deviation: test-data: T1 — the first assertion calls a local helper _portal_add(a, b) (checkpoint, then a + b) instead of the module's async_add — async_add asserts it runs in the main thread, so it would fail in the portal's thread once call_async works; the assertion assert await portal.call_async(<add>, 1, 2) == 3 and its red text "assert None == 3" are unchanged
diff --git a/tests/test_from_thread.py b/tests/test_from_thread.py
index d46d20e..c763d13 100644
--- a/tests/test_from_thread.py
+++ b/tests/test_from_thread.py
@@ -1,5 +1,6 @@
 from __future__ import annotations
 
+import functools
 import math
 import sys
 import threading
@@ -25,11 +26,13 @@ from anyio import (
     get_available_backends,
     get_cancelled_exc_class,
     get_current_task,
+    move_on_after,
     run,
     sleep,
     to_thread,
     wait_all_tasks_blocked,
 )
+from anyio._core._eventloop import current_async_library
 from anyio.from_thread import (
     BlockingPortal,
     BlockingPortalProvider,
@@ -607,6 +610,43 @@ class TestBlockingPortal:
 
         assert cancelled
 
+    def test_start_task_soon_cancel_while_busy(
+        self, anyio_backend_name: str, anyio_backend_options: dict[str, Any]
+    ) -> None:
+        task_cancelled = threading.Event()
+        spinning = threading.Event()
+        release = threading.Event()
+
+        async def wait_cancelled() -> None:
+            try:
+                await sleep(10)
+            except get_cancelled_exc_class():
+                task_cancelled.set()
+                raise
+
+        def spin() -> None:
+            spinning.set()
+            while not release.is_set():
+                pass
+
+        timer = threading.Timer(2, release.set)
+        with start_blocking_portal(anyio_backend_name, anyio_backend_options) as portal:
+            future = portal.start_task_soon(wait_cancelled)
+            portal.call(wait_all_tasks_blocked)
+            timer.start()
+            try:
+                portal.start_task_soon(spin)
+                assert spinning.wait(5)
+                start = time.monotonic()
+                assert future.cancel() is True
+                elapsed = time.monotonic() - start
+                assert elapsed < 1, "future.cancel() blocked"
+                assert future.cancelled()
+                assert task_cancelled.wait(5), "task not cancelled"
+            finally:
+                release.set()
+                timer.cancel()
+
     def test_start_task_soon_with_name(
         self, anyio_backend_name: str, anyio_backend_options: dict[str, Any]
     ) -> None:
@@ -859,3 +899,644 @@ class TestBlockingPortalProvider:
                 raise RuntimeError("boom")
 
         assert future.cancelled()
+
+
+async def _poll_until(predicate: Callable[[], bool], timeout: float = 5) -> bool:
+    with move_on_after(timeout):
+        while not predicate():
+            await sleep(0.01)
+
+    return predicate()
+
+
+async def _portal_add(a: int, b: int) -> int:
+    await checkpoint()
+    return a + b
+
+
+def _spin_until(spinning: threading.Event, release: threading.Event) -> None:
+    spinning.set()
+    while not release.is_set():
+        pass
+
+
+class CallAsyncError(Exception):
+    def __init__(self, message: str, code: int) -> None:
+        super().__init__(message, code)
+        self.code = code
+
+
+@pytest.mark.parametrize("caller_backend", ["asyncio", "trio"])
+class TestCallAsync:
+    def test_results_exceptions_and_usage_errors(
+        self,
+        anyio_backend_name: str,
+        anyio_backend_options: dict[str, Any],
+        caller_backend: str,
+    ) -> None:
+        sentinel = object()
+
+        def sync_sub(a: int, b: int) -> int:
+            return a - b
+
+        async def collect(*args: object) -> list[object]:
+            await checkpoint()
+            return list(args)
+
+        async def returns_nothing() -> None:
+            await checkpoint()
+
+        def raise_sync() -> NoReturn:
+            raise CallAsyncError("sync boom", 42)
+
+        async def raise_async() -> NoReturn:
+            await checkpoint()
+            raise CallAsyncError("async boom", 43)
+
+        with start_blocking_portal(anyio_backend_name, anyio_backend_options) as portal:
+
+            async def main() -> None:
+                assert await portal.call_async(_portal_add, 1, 2) == 3
+                assert await portal.call_async(sync_sub, 5, 2) == 3
+                assert await portal.call_async(lambda: _portal_add(3, 4)) == 7
+                assert (
+                    await portal.call_async(functools.partial(_portal_add, 10), 5)
+                    == 15
+                )
+                assert await portal.call_async(lambda: sentinel) is sentinel
+                assert await portal.call_async(returns_nothing) is None
+                assert await portal.call_async(collect, 1, "a", None, 2.5) == [
+                    1,
+                    "a",
+                    None,
+                    2.5,
+                ]
+
+                with pytest.raises(CallAsyncError) as sync_exc:
+                    await portal.call_async(raise_sync)
+
+                assert type(sync_exc.value) is CallAsyncError
+                assert sync_exc.value.args == ("sync boom", 42)
+                assert sync_exc.value.code == 42
+
+                with pytest.raises(CallAsyncError) as async_exc:
+                    await portal.call_async(raise_async)
+
+                assert type(async_exc.value) is CallAsyncError
+                assert async_exc.value.args == ("async boom", 43)
+                assert async_exc.value.code == 43
+
+                with pytest.raises(KeyError) as key_exc:
+                    await portal.call_async({}.__getitem__, "x")
+
+                assert key_exc.value.args == ("x",)
+                assert await portal.call_async(_portal_add, 2, 2) == 4
+
+            run(main, backend=caller_backend)
+
+            # From a task of the portal's own event loop
+            async def from_portal_loop() -> BaseException | None:
+                try:
+                    await portal.call_async(_portal_add, 1, 1)
+                except RuntimeError as exc:
+                    return exc
+
+                return None
+
+            error = portal.call(from_portal_loop)
+            assert isinstance(error, RuntimeError)
+
+            async def still_usable() -> int:
+                return await portal.call_async(_portal_add, 20, 22)
+
+            assert run(still_usable, backend=caller_backend) == 42
+
+            # A stopped portal
+            with start_blocking_portal(
+                anyio_backend_name, anyio_backend_options
+            ) as stopped_portal:
+                stopped_portal.call(stopped_portal.stop)
+
+                async def call_stopped() -> None:
+                    with pytest.raises(RuntimeError, match="not running"):
+                        await stopped_portal.call_async(_portal_add, 1, 2)
+
+                run(call_stopped, backend=caller_backend)
+
+            async def call_exited() -> None:
+                with pytest.raises(RuntimeError, match="not running"):
+                    await stopped_portal.call_async(_portal_add, 1, 2)
+
+            run(call_exited, backend=caller_backend)
+            assert run(still_usable, backend=caller_backend) == 42
+
+    def test_runs_in_portal_with_context_and_concurrency(
+        self,
+        anyio_backend_name: str,
+        anyio_backend_options: dict[str, Any],
+        caller_backend: str,
+    ) -> None:
+        var: ContextVar[str] = ContextVar("call_async_var", default="unset")
+
+        def where_sync() -> tuple[int, str | None]:
+            return threading.get_ident(), current_async_library()
+
+        async def where_async() -> tuple[int, str | None]:
+            await checkpoint()
+            return threading.get_ident(), current_async_library()
+
+        async def get_var_async() -> str:
+            await checkpoint()
+            return var.get()
+
+        def change_var() -> str:
+            var.set("changed by target")
+            return var.get()
+
+        with start_blocking_portal(anyio_backend_name, anyio_backend_options) as portal:
+            portal_thread_id = portal.call(threading.get_ident)
+
+            async def use_library() -> tuple[list[str], bool, bool]:
+                await sleep(0.01)
+                children: list[str] = []
+                event = Event()
+
+                async def child() -> None:
+                    children.append("child")
+                    event.set()
+
+                async with create_task_group() as tg:
+                    tg.start_soon(child)
+                    await event.wait()
+
+                with move_on_after(0.05) as scope:
+                    await sleep(10)
+
+                worker_id = await to_thread.run_sync(threading.get_ident)
+                return children, scope.cancelled_caught, worker_id != portal_thread_id
+
+            portal_event = portal.call(Event)
+            all_running = portal.call(Event)
+            running = [0]
+
+            async def barrier_target(index: int) -> int:
+                running[0] += 1
+                if running[0] == 20:
+                    all_running.set()
+
+                with fail_after(5):
+                    await all_running.wait()
+
+                return index * 10
+
+            async def main() -> None:
+                assert await portal.call_async(where_sync) == (
+                    portal_thread_id,
+                    anyio_backend_name,
+                )
+                assert await portal.call_async(where_async) == (
+                    portal_thread_id,
+                    anyio_backend_name,
+                )
+                assert await portal.call_async(use_library) == (
+                    ["child"],
+                    True,
+                    True,
+                )
+
+                # Context variables
+                var.set("caller")
+                assert await portal.call_async(var.get) == "caller"
+                assert await portal.call_async(get_var_async) == "caller"
+                assert await portal.call_async(change_var) == "changed by target"
+                assert var.get() == "caller"
+
+                seen: dict[str, str] = {}
+
+                async def with_own_value(value: str) -> None:
+                    var.set(value)
+                    await sleep(0.01)
+                    seen[value] = await portal.call_async(get_var_async)
+
+                with fail_after(10):
+                    async with create_task_group() as tg:
+                        for value in ("a", "b", "c", "d", "e"):
+                            tg.start_soon(with_own_value, value)
+
+                assert seen == {value: value for value in "abcde"}
+
+                # A target that only finishes when another caller task acts
+                async def setter() -> None:
+                    await sleep(0.05)
+                    await portal.call_async(portal_event.set)
+
+                with fail_after(10):
+                    async with create_task_group() as tg:
+                        tg.start_soon(portal.call_async, portal_event.wait)
+                        tg.start_soon(setter)
+
+                # 20 concurrent calls
+                results: dict[int, int] = {}
+
+                async def one_call(index: int) -> None:
+                    results[index] = await portal.call_async(barrier_target, index)
+
+                with fail_after(10):
+                    async with create_task_group() as tg:
+                        for index in range(20):
+                            tg.start_soon(one_call, index)
+
+                assert results == {index: index * 10 for index in range(20)}
+
+            run(main, backend=caller_backend)
+
+            # Two caller loops and a plain thread on the same portal at once
+            all_three = portal.call(Event)
+            arrived = [0]
+
+            async def three_way_target(label: str) -> str:
+                arrived[0] += 1
+                if arrived[0] == 3:
+                    all_three.set()
+
+                with fail_after(5):
+                    await all_three.wait()
+
+                return f"{label} done"
+
+            outcomes: dict[str, object] = {}
+
+            def loop_caller(backend: str) -> None:
+                async def call() -> str:
+                    return await portal.call_async(three_way_target, backend)
+
+                try:
+                    outcomes[backend] = run(call, backend=backend)
+                except BaseException as exc:
+                    outcomes[backend] = exc
+
+            def plain_caller() -> None:
+                try:
+                    outcomes["plain"] = portal.call(three_way_target, "plain")
+                except BaseException as exc:
+                    outcomes["plain"] = exc
+
+            threads = [
+                threading.Thread(target=loop_caller, args=("asyncio",)),
+                threading.Thread(target=loop_caller, args=("trio",)),
+                threading.Thread(target=plain_caller),
+            ]
+            for thread in threads:
+                thread.start()
+
+            for thread in threads:
+                thread.join(15)
+
+            assert outcomes == {
+                "asyncio": "asyncio done",
+                "trio": "trio done",
+                "plain": "plain done",
+            }
+
+    def test_cancel_waits_for_target(
+        self,
+        anyio_backend_name: str,
+        anyio_backend_options: dict[str, Any],
+        caller_backend: str,
+    ) -> None:
+        with start_blocking_portal(anyio_backend_name, anyio_backend_options) as portal:
+            # Main scenario
+            events: list[str] = []
+            resumed_with: list[str] = []
+            reached: list[bool] = []
+
+            async def target() -> None:
+                events.append("started")
+                try:
+                    with move_on_after(5):
+                        await sleep(math.inf)
+
+                    events.append("not cancelled")
+                except get_cancelled_exc_class():
+                    events.append("cancelled")
+                    with CancelScope(shield=True):
+                        await sleep(0.2)
+
+                    events.append("cleanup done")
+                    raise
+
+            async def caller() -> None:
+                try:
+                    await portal.call_async(target)
+                    reached.append(True)
+                except get_cancelled_exc_class():
+                    resumed_with.extend(events)
+                    raise
+
+            async def main() -> None:
+                async with create_task_group() as tg:
+                    tg.start_soon(caller)
+                    started = await _poll_until(lambda: "started" in events)
+                    tg.cancel_scope.cancel()
+
+                assert started, "the target never started"
+                assert events == ["started", "cancelled", "cleanup done"]
+                assert not reached
+                assert resumed_with == ["started", "cancelled", "cleanup done"]
+
+            run(main, backend=caller_backend)
+
+            # The target's cleanup raises another exception
+            cleanup_events: list[str] = []
+            caught: list[BaseException] = []
+
+            async def target_cleanup_error() -> None:
+                cleanup_events.append("started")
+                try:
+                    await sleep(math.inf)
+                except get_cancelled_exc_class():
+                    raise ValueError("cleanup failed") from None
+
+            async def main_cleanup_error() -> None:
+                scope = CancelScope()
+
+                async def caller_cleanup_error() -> None:
+                    with scope:
+                        try:
+                            await portal.call_async(target_cleanup_error)
+                        except ValueError as exc:
+                            caught.append(exc)
+
+                async with create_task_group() as tg:
+                    tg.start_soon(caller_cleanup_error)
+                    started = await _poll_until(lambda: bool(cleanup_events))
+                    scope.cancel()
+
+                assert started, "the target never started"
+                assert len(caught) == 1
+                assert caught[0].args == ("cleanup failed",)
+
+            run(main_cleanup_error, backend=caller_backend)
+
+            # The target catches the cancellation and returns a value
+            async def target_swallow() -> int:
+                try:
+                    await sleep(math.inf)
+                except get_cancelled_exc_class():
+                    return 5
+
+                return 0
+
+            async def main_swallow() -> None:
+                reached_after = False
+                with pytest.raises(TimeoutError):
+                    with fail_after(0.5):
+                        await portal.call_async(target_swallow)
+                        reached_after = True
+
+                assert not reached_after
+
+            run(main_swallow, backend=caller_backend)
+
+            # The caller is already cancelled
+            ended: list[bool] = []
+
+            async def target_short() -> None:
+                await sleep(0.1)
+                ended.append(True)
+
+            async def main_already_cancelled() -> None:
+                reached_after = False
+                with CancelScope() as scope:
+                    scope.cancel()
+                    await portal.call_async(target_short)
+                    reached_after = True
+
+                assert scope.cancelled_caught
+                assert not reached_after
+                await sleep(0.3)
+                assert not ended
+
+            run(main_already_cancelled, backend=caller_backend)
+
+            # The caller is cancelled while the portal's event loop is busy
+            spinning = threading.Event()
+            release = threading.Event()
+            waiter_events: list[str] = []
+            spin_state: dict[str, object] = {}
+
+            async def waiter() -> None:
+                waiter_events.append("started")
+                try:
+                    await sleep(math.inf)
+                except get_cancelled_exc_class():
+                    waiter_events.append("cancelled")
+                    raise
+
+            async def main_spinning() -> None:
+                ticks = [0]
+                caller_scope = CancelScope()
+
+                async def ticker() -> None:
+                    while True:
+                        ticks[0] += 1
+                        await sleep(0.01)
+
+                async def spinning_caller() -> None:
+                    with caller_scope:
+                        await portal.call_async(waiter)
+                        spin_state["reached"] = True
+
+                    spin_state["released_at_resume"] = release.is_set()
+
+                async def spinner() -> None:
+                    await portal.call_async(_spin_until, spinning, release)
+
+                timer = threading.Timer(2, release.set)
+                try:
+                    async with create_task_group() as tg:
+                        tg.start_soon(ticker)
+                        tg.start_soon(spinning_caller)
+                        started = await _poll_until(lambda: bool(waiter_events))
+                        if started:
+                            timer.start()
+                            tg.start_soon(spinner)
+                            spin_state["spinning"] = await _poll_until(
+                                spinning.is_set
+                            )
+                            ticks_at_cancel = ticks[0]
+                            caller_scope.cancel()
+                            await sleep(0.3)
+                            spin_state["ticks"] = ticks[0] - ticks_at_cancel
+                            spin_state["released_early"] = release.is_set()
+                            await _poll_until(
+                                lambda: "released_at_resume" in spin_state, 10
+                            )
+
+                        tg.cancel_scope.cancel()
+                finally:
+                    release.set()
+                    timer.cancel()
+
+                assert started, "the target never started"
+                assert spin_state["spinning"] is True
+                assert spin_state["released_early"] is False
+                assert isinstance(spin_state["ticks"], int)
+                assert spin_state["ticks"] >= 5
+                assert "reached" not in spin_state
+                assert spin_state["released_at_resume"] is True
+                assert waiter_events == ["started", "cancelled"]
+
+            run(main_spinning, backend=caller_backend)
+
+            # The portal is still usable
+            async def still_usable() -> int:
+                return await portal.call_async(_portal_add, 1, 2)
+
+            assert run(still_usable, backend=caller_backend) == 3
+
+    def test_abandon_on_cancel(
+        self,
+        anyio_backend_name: str,
+        anyio_backend_options: dict[str, Any],
+        caller_backend: str,
+    ) -> None:
+        with start_blocking_portal(anyio_backend_name, anyio_backend_options) as portal:
+            # The caller does not wait for a slow cleanup
+            started_events: list[str] = []
+            cleanup_done = threading.Event()
+            timings: dict[str, object] = {}
+
+            async def slow_cleanup_target() -> None:
+                started_events.append("started")
+                try:
+                    await sleep(math.inf)
+                finally:
+                    with CancelScope(shield=True):
+                        await sleep(1)
+
+                    cleanup_done.set()
+
+            async def main() -> None:
+                async with create_task_group() as tg:
+                    tg.start_soon(
+                        functools.partial(
+                            portal.call_async,
+                            slow_cleanup_target,
+                            abandon_on_cancel=True,
+                        )
+                    )
+                    started = await _poll_until(lambda: bool(started_events))
+                    cancelled_at = time.monotonic()
+                    tg.cancel_scope.cancel()
+
+                timings["elapsed"] = time.monotonic() - cancelled_at
+                timings["cleanup_done_at_resume"] = cleanup_done.is_set()
+                assert started, "the target never started"
+
+            run(main, backend=caller_backend)
+            elapsed = timings["elapsed"]
+            assert isinstance(elapsed, float)
+            assert elapsed < 0.5
+            assert timings["cleanup_done_at_resume"] is False
+            assert cleanup_done.wait(5)
+
+            # The caller is cancelled while the portal's event loop is busy
+            spinning = threading.Event()
+            release = threading.Event()
+            waiter_events: list[str] = []
+            spin_state: dict[str, object] = {}
+
+            async def waiter() -> None:
+                waiter_events.append("started")
+                await sleep(math.inf)
+
+            async def main_spinning() -> None:
+                caller_scope = CancelScope()
+
+                async def abandoning_caller() -> None:
+                    with caller_scope:
+                        await portal.call_async(waiter, abandon_on_cancel=True)
+                        spin_state["reached"] = True
+
+                    spin_state["resumed_at"] = time.monotonic()
+                    spin_state["released_at_resume"] = release.is_set()
+
+                async def spinner() -> None:
+                    await portal.call_async(_spin_until, spinning, release)
+
+                timer = threading.Timer(2, release.set)
+                try:
+                    async with create_task_group() as tg:
+                        tg.start_soon(abandoning_caller)
+                        started = await _poll_until(lambda: bool(waiter_events))
+                        if started:
+                            timer.start()
+                            tg.start_soon(spinner)
+                            spin_state["spinning"] = await _poll_until(
+                                spinning.is_set
+                            )
+                            cancelled_at = time.monotonic()
+                            caller_scope.cancel()
+                            await _poll_until(lambda: "resumed_at" in spin_state, 10)
+                            spin_state["cancelled_at"] = cancelled_at
+                finally:
+                    release.set()
+                    timer.cancel()
+
+                assert started, "the target never started"
+                assert spin_state["spinning"] is True
+                assert "reached" not in spin_state
+                assert spin_state["released_at_resume"] is False
+                resumed_at = spin_state["resumed_at"]
+                cancelled_at = spin_state["cancelled_at"]
+                assert isinstance(resumed_at, float)
+                assert isinstance(cancelled_at, float)
+                assert resumed_at - cancelled_at < 0.5
+
+            run(main_spinning, backend=caller_backend)
+
+            # A cleanup error of an abandoned target is not raised anywhere
+            error_events: list[str] = []
+
+            async def cleanup_error_target() -> None:
+                error_events.append("started")
+                try:
+                    await sleep(math.inf)
+                except get_cancelled_exc_class():
+                    error_events.append("cancelled")
+                    raise ValueError("abandoned cleanup failed") from None
+
+            async def main_cleanup_error() -> None:
+                with CancelScope() as scope:
+                    async with create_task_group() as tg:
+                        tg.start_soon(
+                            functools.partial(
+                                portal.call_async,
+                                cleanup_error_target,
+                                abandon_on_cancel=True,
+                            )
+                        )
+                        started = await _poll_until(lambda: bool(error_events))
+                        scope.cancel()
+
+                assert started, "the target never started"
+                await _poll_until(lambda: "cancelled" in error_events)
+                assert error_events == ["started", "cancelled"]
+
+            run(main_cleanup_error, backend=caller_backend)
+
+            # Without a cancellation nothing changes
+            async def main_no_cancel() -> None:
+                assert (
+                    await portal.call_async(_portal_add, 1, 2, abandon_on_cancel=True)
+                    == 3
+                )
+                with pytest.raises(KeyError) as key_exc:
+                    await portal.call_async(
+                        {}.__getitem__, "x", abandon_on_cancel=True
+                    )
+
+                assert key_exc.value.args == ("x",)
+
+            run(main_no_cancel, backend=caller_backend)
