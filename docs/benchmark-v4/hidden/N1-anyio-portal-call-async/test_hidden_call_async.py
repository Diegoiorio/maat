"""Hidden acceptance tests, N1: `BlockingPortal.call_async()`. Behaviour only, through the public API of anyio.

Each case starts a blocking portal in its own thread with `start_blocking_portal(backend=TARGET)` and calls it from
an event loop started with `anyio.run(..., backend=CALLER)` in the test's thread: the four pairs of asyncio and Trio.
Waits on threads go through `to_thread.run_sync`, so that the caller's event loop is never blocked by the test itself.
"""

from __future__ import annotations

import asyncio
import math
import threading
import time
from contextlib import contextmanager
from contextvars import ContextVar
from functools import partial
from typing import Any, Iterator

import pytest
import trio

import anyio
from anyio import (
    CancelScope,
    Event,
    create_task_group,
    fail_after,
    get_cancelled_exc_class,
    move_on_after,
    sleep,
    to_thread,
)
from anyio.from_thread import BlockingPortal, start_blocking_portal
from anyio.lowlevel import checkpoint

BACKENDS = ["asyncio", "trio"]
PAIRS = [pytest.param(c, t, id=f"{c}-to-{t}") for c in BACKENDS for t in BACKENDS]
WAIT = 10.0  # seconds: an upper bound that a correct implementation never gets near

var: ContextVar[str] = ContextVar("hidden_n1_var")


@contextmanager
def portal_on(target: str) -> Iterator[BlockingPortal]:
    with start_blocking_portal(backend=target) as portal:
        yield portal


def run_caller(caller: str, func: Any, *args: Any) -> Any:
    return anyio.run(func, *args, backend=caller)


async def wait_thread_event(ev: threading.Event, timeout: float = WAIT) -> bool:
    return await to_thread.run_sync(ev.wait, timeout)


def assert_in_backend(target: str) -> None:
    """Raises unless the running code is a task of the given event loop."""
    if target == "asyncio":
        assert asyncio.current_task() is not None
    else:
        assert trio.lowlevel.current_task() is not None


# ---- FR1: results -----------------------------------------------------------------------------------------------


@pytest.mark.parametrize("caller, target", PAIRS)
def test_fr1_coroutine_function_result(caller: str, target: str) -> None:
    async def add(a: int, b: int, c: int) -> tuple[int, int, int, int]:
        await sleep(0.01)
        return a, b, c, a * 100 + b * 10 + c

    async def main(portal: BlockingPortal) -> Any:
        return await portal.call_async(add, 1, 2, 3)

    with portal_on(target) as portal:
        assert run_caller(caller, main, portal) == (1, 2, 3, 123)


@pytest.mark.parametrize("caller, target", PAIRS)
def test_fr1_sync_function_result(caller: str, target: str) -> None:
    def join(*parts: str) -> str:
        return "-".join(parts)

    async def main(portal: BlockingPortal) -> Any:
        return await portal.call_async(join, "a", "b", "c")

    with portal_on(target) as portal:
        assert run_caller(caller, main, portal) == "a-b-c"


@pytest.mark.parametrize("caller, target", PAIRS)
def test_fr1_callable_returning_awaitable(caller: str, target: str) -> None:
    async def twice(x: int) -> int:
        await checkpoint()
        return 2 * x

    async def main(portal: BlockingPortal) -> Any:
        a = await portal.call_async(lambda: twice(21))
        b = await portal.call_async(partial(twice, 5))
        return a, b

    with portal_on(target) as portal:
        assert run_caller(caller, main, portal) == (42, 10)


@pytest.mark.parametrize("caller, target", PAIRS)
def test_fr1_object_identity_and_none(caller: str, target: str) -> None:
    payload = {"k": [1, 2]}

    async def same(x: object) -> object:
        await checkpoint()
        return x

    async def nothing() -> None:
        await checkpoint()

    async def main(portal: BlockingPortal) -> Any:
        return await portal.call_async(same, payload), await portal.call_async(nothing)

    with portal_on(target) as portal:
        got, none = run_caller(caller, main, portal)
    assert got is payload
    assert none is None


# ---- FR2: where the callable runs ------------------------------------------------------------------------------


@pytest.mark.parametrize("caller, target", PAIRS)
def test_fr2_runs_in_the_portal_thread(caller: str, target: str) -> None:
    async def where() -> int:
        await checkpoint()
        return threading.get_ident()

    def where_sync() -> int:
        return threading.get_ident()

    async def main(portal: BlockingPortal) -> Any:
        return await portal.call_async(where), await portal.call_async(where_sync)

    with portal_on(target) as portal:
        portal_thread = portal.call(threading.get_ident)
        a, b = run_caller(caller, main, portal)
    assert a == b == portal_thread
    assert portal_thread != threading.get_ident()


@pytest.mark.parametrize("caller, target", PAIRS)
def test_fr2_anyio_works_in_the_portal_backend(caller: str, target: str) -> None:
    async def child(results: list[str]) -> None:
        await sleep(0.01)
        results.append("child")

    async def use_anyio() -> list[str]:
        assert_in_backend(target)
        results: list[str] = []
        ev = Event()

        async def set_event() -> None:
            await sleep(0.01)
            ev.set()

        async with create_task_group() as tg:
            tg.start_soon(child, results)
            tg.start_soon(set_event)
        await ev.wait()
        results.append(str(await to_thread.run_sync(lambda: 7)))
        with move_on_after(0.01) as scope:
            await sleep(5)
        results.append("timeout" if scope.cancelled_caught else "no timeout")
        with CancelScope() as inner:
            inner.cancel()
            await sleep(5)
        results.append("cancelled" if inner.cancelled_caught else "not cancelled")
        assert_in_backend(target)
        return results

    async def main(portal: BlockingPortal) -> Any:
        return await portal.call_async(use_anyio)

    with portal_on(target) as portal:
        assert run_caller(caller, main, portal) == ["child", "7", "timeout", "cancelled"]


# ---- FR3: exceptions -------------------------------------------------------------------------------------------


class CustomError(Exception):
    def __init__(self, msg: str, code: int) -> None:
        super().__init__(msg, code)
        self.code = code


@pytest.mark.parametrize("caller, target", PAIRS)
def test_fr3_exception_of_a_coroutine_function(caller: str, target: str) -> None:
    async def fail() -> None:
        await sleep(0.01)
        raise CustomError("boom", 42)

    async def ok() -> str:
        return "still works"

    async def main(portal: BlockingPortal) -> Any:
        with pytest.raises(CustomError) as info:
            await portal.call_async(fail)
        return info.value.args, info.value.code, await portal.call_async(ok)

    with portal_on(target) as portal:
        assert run_caller(caller, main, portal) == (("boom", 42), 42, "still works")


@pytest.mark.parametrize("caller, target", PAIRS)
def test_fr3_exception_of_a_sync_function(caller: str, target: str) -> None:
    def fail() -> None:
        raise ValueError("sync boom")

    async def main(portal: BlockingPortal) -> Any:
        with pytest.raises(ValueError, match="^sync boom$"):
            await portal.call_async(fail)
        with pytest.raises(LookupError):
            await portal.call_async({}.__getitem__, "missing")
        return await portal.call_async(len, "abc")

    with portal_on(target) as portal:
        assert run_caller(caller, main, portal) == 3


# ---- FR4: context ----------------------------------------------------------------------------------------------


@pytest.mark.parametrize("caller, target", PAIRS)
def test_fr4_context_of_the_caller_is_visible(caller: str, target: str) -> None:
    async def read_async() -> str:
        await checkpoint()
        return var.get("unset")

    def read_sync() -> str:
        return var.get("unset")

    async def main(portal: BlockingPortal) -> Any:
        var.set("from the caller")
        return await portal.call_async(read_async), await portal.call_async(read_sync)

    with portal_on(target) as portal:
        assert run_caller(caller, main, portal) == ("from the caller", "from the caller")


@pytest.mark.parametrize("caller, target", PAIRS)
def test_fr4_changes_do_not_reach_the_caller(caller: str, target: str) -> None:
    async def change() -> str:
        var.set("changed by the target")
        await checkpoint()
        return var.get()

    async def main(portal: BlockingPortal) -> Any:
        var.set("caller")
        inside = await portal.call_async(change)
        return inside, var.get()

    with portal_on(target) as portal:
        assert run_caller(caller, main, portal) == ("changed by the target", "caller")


@pytest.mark.parametrize("caller, target", PAIRS)
def test_fr4_concurrent_calls_see_their_own_context(caller: str, target: str) -> None:
    async def read_later() -> str:
        await sleep(0.05)
        return var.get("unset")

    async def one(portal: BlockingPortal, value: str, out: dict[str, str]) -> None:
        var.set(value)
        out[value] = await portal.call_async(read_later)

    async def main(portal: BlockingPortal) -> Any:
        out: dict[str, str] = {}
        async with create_task_group() as tg:
            for i in range(5):
                tg.start_soon(one, portal, f"v{i}", out)
        return out

    with portal_on(target) as portal:
        assert run_caller(caller, main, portal) == {f"v{i}": f"v{i}" for i in range(5)}


# ---- FR5: the caller's event loop is not blocked; concurrent calls ------------------------------------------------


@pytest.mark.parametrize("caller, target", PAIRS)
def test_fr5_caller_loop_keeps_running_during_a_call(caller: str, target: str) -> None:
    started = threading.Event()
    go_on = threading.Event()

    async def wait_for_the_caller() -> bool:
        started.set()
        return await to_thread.run_sync(go_on.wait, WAIT)

    async def release_from_the_caller_loop() -> None:
        # polls with the caller's own sleep: it runs only if the caller's loop is free
        with fail_after(WAIT):
            while not started.is_set():
                await sleep(0.01)
        go_on.set()

    async def main(portal: BlockingPortal) -> Any:
        async with create_task_group() as tg:
            tg.start_soon(release_from_the_caller_loop)
            return await portal.call_async(wait_for_the_caller)

    with portal_on(target) as portal:
        assert run_caller(caller, main, portal) is True


@pytest.mark.parametrize("caller, target", PAIRS)
def test_fr5_many_concurrent_calls_overlap(caller: str, target: str) -> None:
    n = 20
    state = {"in": 0}
    lock = threading.Lock()
    all_in = threading.Event()

    async def rendezvous(i: int) -> int:
        with lock:
            state["in"] += 1
            if state["in"] == n:
                all_in.set()
        # every call must be running at the same time: a call that waited for the previous one would never see n
        with fail_after(WAIT):
            while not all_in.is_set():
                await sleep(0.005)
        return i * i

    async def one(portal: BlockingPortal, i: int, out: dict[int, int]) -> None:
        out[i] = await portal.call_async(rendezvous, i)

    async def main(portal: BlockingPortal) -> Any:
        out: dict[int, int] = {}
        async with create_task_group() as tg:
            for i in range(n):
                tg.start_soon(one, portal, i, out)
        return out

    with portal_on(target) as portal:
        assert run_caller(caller, main, portal) == {i: i * i for i in range(n)}


@pytest.mark.parametrize("target", BACKENDS)
def test_fr5_two_caller_loops_and_a_thread_at_once(target: str) -> None:
    async def echo(tag: str, i: int) -> str:
        await sleep(0.001 * (i % 3))
        return f"{tag}{i}"

    async def calls(portal: BlockingPortal, tag: str) -> list[str]:
        out: list[str] = []
        async with create_task_group() as tg:
            for i in range(10):

                async def one(i: int = i) -> None:
                    out.append(await portal.call_async(echo, tag, i))

                tg.start_soon(one)
        return sorted(out)

    results: dict[str, Any] = {}

    def in_thread(caller: str) -> None:
        try:
            results[caller] = anyio.run(calls, portal, caller, backend=caller)
        except BaseException as exc:  # reported below
            results[caller] = exc

    def plain_thread() -> None:
        try:
            results["thread"] = sorted(portal.call(echo, "thread", i) for i in range(10))
        except BaseException as exc:
            results["thread"] = exc

    with portal_on(target) as portal:
        threads = [threading.Thread(target=in_thread, args=(c,)) for c in BACKENDS]
        threads.append(threading.Thread(target=plain_thread))
        for t in threads:
            t.start()
        for t in threads:
            t.join(WAIT * 3)
        assert not any(t.is_alive() for t in threads)
    for tag in ["asyncio", "trio", "thread"]:
        assert results[tag] == sorted(f"{tag}{i}" for i in range(10)), results[tag]


# ---- FR6: cancellation, default behaviour ------------------------------------------------------------------------


@pytest.mark.parametrize("caller, target", PAIRS)
def test_fr6_cancelling_the_caller_cancels_the_target(caller: str, target: str) -> None:
    started = threading.Event()
    saw_cancel = threading.Event()
    finished = threading.Event()
    after_await: list[str] = []

    async def wait_forever() -> None:
        started.set()
        try:
            await sleep(math.inf)
        except get_cancelled_exc_class():
            saw_cancel.set()
            raise
        finally:
            finished.set()

    async def main(portal: BlockingPortal) -> bool:
        with CancelScope() as scope:
            async with create_task_group() as tg:

                async def cancel_when_started() -> None:
                    assert await wait_thread_event(started)
                    scope.cancel()

                tg.start_soon(cancel_when_started)
                await portal.call_async(wait_forever)
                after_await.append("reached")
        return scope.cancelled_caught

    with portal_on(target) as portal:
        assert run_caller(caller, main, portal) is True
        assert finished.wait(WAIT)
        assert saw_cancel.is_set()
        assert after_await == []
        assert portal.call(lambda: "usable") == "usable"


@pytest.mark.parametrize("caller, target", PAIRS)
def test_fr6_default_waits_for_the_cleanup(caller: str, target: str) -> None:
    started = threading.Event()
    cleanup_started = threading.Event()
    release = threading.Event()
    finished = threading.Event()
    log: list[str] = []

    async def slow_cleanup() -> None:
        started.set()
        try:
            await sleep(math.inf)
        finally:
            cleanup_started.set()
            with CancelScope(shield=True):
                await to_thread.run_sync(release.wait, WAIT)
            log.append("cleanup done")
            finished.set()

    async def main(portal: BlockingPortal) -> bool:
        async def caller_task(*, task_status: Any) -> None:
            with CancelScope() as scope:
                task_status.started(scope)
                await portal.call_async(slow_cleanup)
            log.append("caller resumed")

        async with create_task_group() as tg:
            scope = await tg.start(caller_task)
            assert await wait_thread_event(started)
            scope.cancel()
            assert await wait_thread_event(cleanup_started)
            await sleep(0.3)
            log.append("released")
            release.set()
        return scope.cancelled_caught

    with portal_on(target) as portal:
        assert run_caller(caller, main, portal) is True
        assert finished.wait(WAIT)
    assert log == ["released", "cleanup done", "caller resumed"]


@pytest.mark.parametrize("caller, target", PAIRS)
def test_fr6_exception_of_the_cleanup_reaches_the_caller(caller: str, target: str) -> None:
    started = threading.Event()

    async def failing_cleanup() -> None:
        started.set()
        try:
            await sleep(math.inf)
        finally:
            with CancelScope(shield=True):
                await sleep(0.05)
            raise ValueError("cleanup failed")

    async def main(portal: BlockingPortal) -> Any:
        outcome = "nothing"
        with CancelScope() as scope:
            async with create_task_group() as tg:

                async def cancel_when_started() -> None:
                    assert await wait_thread_event(started)
                    scope.cancel()

                tg.start_soon(cancel_when_started)
                try:
                    await portal.call_async(failing_cleanup)
                except ValueError as exc:
                    outcome = f"ValueError: {exc}"
        return outcome

    with portal_on(target) as portal:
        assert run_caller(caller, main, portal) == "ValueError: cleanup failed"
        assert portal.call(lambda: "usable") == "usable"


@pytest.mark.parametrize("caller, target", PAIRS)
def test_fr6_target_that_returns_anyway_still_cancels_the_caller(caller: str, target: str) -> None:
    started = threading.Event()
    returned = threading.Event()
    after_await: list[Any] = []

    async def swallow() -> str:
        started.set()
        try:
            await sleep(math.inf)
        except get_cancelled_exc_class():
            pass
        returned.set()
        return "returned anyway"

    async def main(portal: BlockingPortal) -> bool:
        with CancelScope() as scope:
            async with create_task_group() as tg:

                async def cancel_when_started() -> None:
                    assert await wait_thread_event(started)
                    scope.cancel()

                tg.start_soon(cancel_when_started)
                after_await.append(await portal.call_async(swallow))
        return scope.cancelled_caught

    with portal_on(target) as portal:
        assert run_caller(caller, main, portal) is True
        assert returned.wait(WAIT)
    assert after_await == []


@pytest.mark.parametrize("caller, target", PAIRS)
def test_fr6_timeout_of_the_caller(caller: str, target: str) -> None:
    finished = threading.Event()

    async def wait_forever() -> None:
        try:
            await sleep(math.inf)
        finally:
            finished.set()

    async def main(portal: BlockingPortal) -> Any:
        with move_on_after(0.2) as scope:
            await portal.call_async(wait_forever)
        with pytest.raises(TimeoutError):
            with fail_after(0.2):
                await portal.call_async(sleep, math.inf)
        return scope.cancelled_caught, await portal.call_async(lambda: "after")

    with portal_on(target) as portal:
        assert run_caller(caller, main, portal) == (True, "after")
        assert finished.wait(WAIT)


@pytest.mark.parametrize("caller, target", PAIRS)
def test_fr6_caller_already_cancelled(caller: str, target: str) -> None:
    completed = threading.Event()

    async def long_task() -> str:
        await sleep(30)
        completed.set()
        return "completed"

    async def main(portal: BlockingPortal) -> Any:
        after_await: list[str] = []
        t0 = time.monotonic()
        with CancelScope() as scope:
            scope.cancel()
            after_await.append(await portal.call_async(long_task))
        return scope.cancelled_caught, after_await, time.monotonic() - t0, await portal.call_async(lambda: "next")

    with portal_on(target) as portal:
        caught, after_await, elapsed, nxt = run_caller(caller, main, portal)
    assert caught is True
    assert after_await == []
    assert elapsed < WAIT
    assert nxt == "next"
    assert not completed.is_set()


@pytest.mark.parametrize("caller, target", PAIRS)
def test_fr6_cancel_does_not_block_the_caller_loop(caller: str, target: str) -> None:
    """The portal's loop is busy (blocked by a synchronous wait) when the caller is cancelled. Default mode: the
    caller waits for the target, but its own event loop must stay free; here only the caller's loop can end the
    busy wait."""
    started = threading.Event()
    release = threading.Event()
    released_in_time: list[bool] = []

    async def busy_loop() -> None:
        started.set()
        released_in_time.append(release.wait(WAIT))  # blocks the portal's event loop
        await sleep(math.inf)

    async def main(portal: BlockingPortal) -> bool:
        with CancelScope() as scope:
            async with create_task_group() as tg:

                async def cancel_then_release() -> None:
                    assert await wait_thread_event(started)
                    scope.cancel()
                    with CancelScope(shield=True):
                        await sleep(0.1)  # needs the caller's loop to be free
                        release.set()

                tg.start_soon(cancel_then_release)
                await portal.call_async(busy_loop)
        return scope.cancelled_caught

    with portal_on(target) as portal:
        try:
            assert run_caller(caller, main, portal) is True
        finally:
            release.set()
    assert released_in_time == [True]


# ---- FR7: abandon_on_cancel=True -------------------------------------------------------------------------------


@pytest.mark.parametrize("caller, target", PAIRS)
def test_fr7_abandon_returns_before_the_cleanup(caller: str, target: str) -> None:
    started = threading.Event()
    cleanup_started = threading.Event()
    release = threading.Event()
    finished = threading.Event()

    async def slow_cleanup() -> str:
        started.set()
        try:
            await sleep(math.inf)
        finally:
            cleanup_started.set()
            with CancelScope(shield=True):
                await to_thread.run_sync(release.wait, WAIT)
            finished.set()
        return "unreachable"

    async def main(portal: BlockingPortal) -> Any:
        with CancelScope() as scope:
            async with create_task_group() as tg:

                async def cancel_when_started() -> None:
                    assert await wait_thread_event(started)
                    scope.cancel()

                tg.start_soon(cancel_when_started)
                await portal.call_async(slow_cleanup, abandon_on_cancel=True)
        # back in the caller while the target is still cleaning up
        return scope.cancelled_caught, finished.is_set(), await wait_thread_event(cleanup_started)

    with portal_on(target) as portal:
        try:
            assert run_caller(caller, main, portal) == (True, False, True)
        finally:
            release.set()
        assert finished.wait(WAIT)
        assert portal.call(lambda: "usable") == "usable"


@pytest.mark.parametrize("caller, target", PAIRS)
def test_fr7_abandon_ignores_the_outcome_of_the_target(caller: str, target: str) -> None:
    started = threading.Event()
    release = threading.Event()
    raised = threading.Event()

    async def failing_cleanup() -> None:
        started.set()
        try:
            await sleep(math.inf)
        finally:
            with CancelScope(shield=True):
                await to_thread.run_sync(release.wait, WAIT)
            raised.set()
            raise ValueError("ignored")

    async def main(portal: BlockingPortal) -> Any:
        outcome = "cancelled only"
        with CancelScope() as scope:
            async with create_task_group() as tg:

                async def cancel_when_started() -> None:
                    assert await wait_thread_event(started)
                    scope.cancel()

                tg.start_soon(cancel_when_started)
                try:
                    await portal.call_async(failing_cleanup, abandon_on_cancel=True)
                except ValueError:
                    outcome = "ValueError"
        release.set()
        assert await wait_thread_event(raised)
        await sleep(0.1)
        return outcome, scope.cancelled_caught, await portal.call_async(lambda: "usable")

    with portal_on(target) as portal:
        try:
            assert run_caller(caller, main, portal) == ("cancelled only", True, "usable")
        finally:
            release.set()


@pytest.mark.parametrize("caller, target", PAIRS)
def test_fr7_abandon_while_the_portal_loop_is_busy(caller: str, target: str) -> None:
    started = threading.Event()
    release = threading.Event()
    released_in_time: list[bool] = []

    async def busy_loop() -> None:
        started.set()
        released_in_time.append(release.wait(WAIT))  # blocks the portal's event loop
        await checkpoint()

    async def main(portal: BlockingPortal) -> bool:
        with CancelScope() as scope:
            async with create_task_group() as tg:

                async def cancel_when_started() -> None:
                    assert await wait_thread_event(started)
                    scope.cancel()

                tg.start_soon(cancel_when_started)
                await portal.call_async(busy_loop, abandon_on_cancel=True)
        release.set()  # only reached once the caller is back
        return scope.cancelled_caught

    with portal_on(target) as portal:
        try:
            assert run_caller(caller, main, portal) is True
        finally:
            release.set()
    assert released_in_time == [True]


@pytest.mark.parametrize("caller, target", PAIRS)
def test_fr7_abandon_without_cancellation_is_an_ordinary_call(caller: str, target: str) -> None:
    async def value() -> str:
        await sleep(0.01)
        return "value"

    def fail() -> None:
        raise KeyError("k")

    async def main(portal: BlockingPortal) -> Any:
        with pytest.raises(KeyError):
            await portal.call_async(fail, abandon_on_cancel=True)
        return await portal.call_async(value, abandon_on_cancel=True)

    with portal_on(target) as portal:
        assert run_caller(caller, main, portal) == "value"


# ---- FR9: errors -----------------------------------------------------------------------------------------------


@pytest.mark.parametrize("caller, target", PAIRS)
def test_fr9_portal_not_running(caller: str, target: str) -> None:
    calls: list[str] = []

    async def record() -> None:
        calls.append("ran")

    async def main(portal: BlockingPortal) -> str:
        with pytest.raises(RuntimeError):
            await portal.call_async(record)
        return "raised"

    with portal_on(target) as portal:
        pass
    assert run_caller(caller, main, portal) == "raised"
    assert calls == []


@pytest.mark.parametrize("target", BACKENDS)
def test_fr9_called_from_the_portal_thread(target: str) -> None:
    async def inner() -> str:
        return "inner"

    with portal_on(target) as portal:

        async def from_inside() -> str:
            try:
                await portal.call_async(inner)
            except RuntimeError:
                return "RuntimeError"
            return "no error"

        assert portal.call(from_inside) == "RuntimeError"
        assert portal.call(lambda: "usable") == "usable"


@pytest.mark.parametrize("backend", BACKENDS)
def test_fr9_portal_of_the_same_loop(backend: str) -> None:
    async def inner() -> str:
        return "inner"

    async def main() -> str:
        async with BlockingPortal() as portal:
            try:
                await portal.call_async(inner)
            except RuntimeError:
                return "RuntimeError"
            return "no error"

    assert anyio.run(main, backend=backend) == "RuntimeError"


@pytest.mark.parametrize("caller, target", PAIRS)
def test_fr2_portal_opened_with_async_with_in_another_thread(caller: str, target: str) -> None:
    """A BlockingPortal opened with `async with` in an event loop that a plain thread runs."""
    ready = threading.Event()
    box: dict[str, Any] = {}

    async def serve() -> None:
        async with BlockingPortal() as portal:
            box["portal"] = portal
            box["thread"] = threading.get_ident()
            ready.set()
            await portal.sleep_until_stopped()

    server = threading.Thread(target=anyio.run, args=(serve,), kwargs={"backend": target})
    server.start()
    try:
        assert ready.wait(WAIT)
        portal: BlockingPortal = box["portal"]

        async def where() -> tuple[int, str]:
            await sleep(0.01)
            return threading.get_ident(), "ok"

        async def main() -> Any:
            return await portal.call_async(where)

        assert anyio.run(main, backend=caller) == (box["thread"], "ok")
    finally:
        if "portal" in box:
            box["portal"].call(box["portal"].stop)
        server.join(WAIT)
    assert not server.is_alive()


# ---- FR8: cancelling a Future of start_task_soon() from a thread --------------------------------------------------


@pytest.mark.parametrize("target", BACKENDS)
def test_fr8_future_cancel_does_not_block_the_thread(target: str) -> None:
    started = threading.Event()
    release = threading.Event()
    finished = threading.Event()
    released_in_time: list[bool] = []

    async def busy_loop() -> None:
        started.set()
        released_in_time.append(release.wait(WAIT))  # blocks the portal's event loop
        try:
            await sleep(math.inf)
        finally:
            finished.set()

    with portal_on(target) as portal:
        try:
            future = portal.start_task_soon(busy_loop)
            assert started.wait(WAIT)
            assert future.cancel()
            release.set()  # only reached once cancel() has returned
        finally:
            release.set()
        assert finished.wait(WAIT)
        assert future.cancelled()
    assert released_in_time == [True]


@pytest.mark.parametrize("target", BACKENDS)
def test_fr8_future_cancel_still_cancels_the_task(target: str) -> None:
    started = threading.Event()
    finished = threading.Event()

    async def wait_forever() -> None:
        started.set()
        try:
            await sleep(math.inf)
        finally:
            finished.set()

    with portal_on(target) as portal:
        future = portal.start_task_soon(wait_forever)
        assert started.wait(WAIT)
        assert future.cancel()
        assert finished.wait(WAIT)
        assert future.cancelled()
        assert portal.call(lambda: "usable") == "usable"


# ---- FR10: the rest of the portal does not change ------------------------------------------------------------------


@pytest.mark.parametrize("target", BACKENDS)
def test_fr10_call_from_a_thread(target: str) -> None:
    async def add(a: int, b: int) -> int:
        await sleep(0.01)
        return a + b

    def fail() -> None:
        raise ValueError("from call")

    with portal_on(target) as portal:
        assert portal.call(add, 1, 2) == 3
        assert portal.call(lambda: "sync") == "sync"
        with pytest.raises(ValueError, match="from call"):
            portal.call(fail)


@pytest.mark.parametrize("target", BACKENDS)
def test_fr10_start_task_soon_and_start_task(target: str) -> None:
    async def value(x: int) -> int:
        await sleep(0.01)
        return x

    async def starter(*, task_status: Any) -> str:
        task_status.started("ready")
        await sleep(0.01)
        return "done"

    with portal_on(target) as portal:
        assert portal.start_task_soon(value, 5).result(WAIT) == 5
        future, status = portal.start_task(starter)
        assert status == "ready"
        assert future.result(WAIT) == "done"


@pytest.mark.parametrize("target", BACKENDS)
def test_fr10_call_from_the_portal_thread_still_raises(target: str) -> None:
    with portal_on(target) as portal:

        def from_inside() -> str:
            try:
                portal.call(lambda: None)
            except RuntimeError:
                return "RuntimeError"
            return "no error"

        assert portal.call(from_inside) == "RuntimeError"


@pytest.mark.parametrize("target", BACKENDS)
def test_fr10_from_thread_run_unchanged(target: str) -> None:
    async def value() -> str:
        await sleep(0.01)
        return "from_thread.run"

    async def main() -> str:
        return await to_thread.run_sync(anyio.from_thread.run, value)

    assert anyio.run(main, backend=target) == "from_thread.run"


# ---- the project's own suite ---------------------------------------------------------------------------------------


def test_project_suite() -> None:
    """The project's own suite on the final tree (the gate's subset, tests of the agent included), minus the declared
    failures."""
    import os
    from pathlib import Path

    assert Path(os.environ["N1_SUITE_RC"]).read_text().strip() == "0"
