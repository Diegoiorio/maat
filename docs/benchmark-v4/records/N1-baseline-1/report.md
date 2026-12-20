I've added `BlockingPortal.call_async()` and fixed `Future.cancel()` so it no longer blocks. The full AC2 test command passes: 3436 passed, 118 skipped, 5 xfailed, 0 failed in about 94 seconds. The linters and the type checker could not be run, because ruff, mypy and pre-commit are not installed here.

## What changed
- **`src/anyio/from_thread.py`**
  - **New `call_async(func, *args, abandon_on_cancel=False)`:** it is typed like `call()` and has a docstring.
    - It raises `RuntimeError` if the portal is stopped or if it is called from the portal's own thread.
    - If the caller is already cancelled, it raises at once and starts nothing in the portal.
    - Otherwise the call runs as a task in the portal's task group, in a copy of the caller's context variables.
    - The caller waits without blocking its event loop and is woken when the target finishes.
  - **Cancelling the caller:** a cancel request is sent to the portal without waiting.
    - By default the caller then waits for the target to end. If the target's cleanup raised an error, the caller gets that error; otherwise its own cancellation continues.
    - With `abandon_on_cancel=True` the caller's cancellation continues at once, and whatever the target does afterwards is dropped.
  - **FR8 fix:** the cancel callback of `start_task_soon()` futures now sends the cancel request without waiting, instead of blocking until the portal's loop is free.
- **`src/anyio/abc/_eventloop.py`, `src/anyio/_backends/_asyncio.py`, `src/anyio/_backends/_trio.py`:** new backend method `run_sync_soon_from_thread()`. It schedules a function on another event loop without waiting for it. On asyncio it uses `call_soon_threadsafe`; on Trio it uses `TrioToken.run_sync_soon`. It is not abstract, and the default (for third-party backends) uses a helper thread, so existing backends keep working.
- **`tests/test_from_thread.py`:** new `TestCallAsync` class covering FR1–FR7 and FR9, plus `test_cancel_start_task_soon_future_portal_busy` for FR8. The portal fixture covers four kinds of portal: asyncio and Trio, each started with `start_blocking_portal()` or with `async with BlockingPortal()` in another thread. Each test runs with the caller on all four test backends (asyncio, uvloop, eager-task asyncio, Trio). There is also a sync test where an asyncio loop, a Trio loop and a plain thread call the same portal at the same time.
- **Docs and changelog (optional per the spec):** a new section in `docs/threads.rst` with the snippet `docs/snippets/threads/call_async.py`, and two news fragments, `changelog.d/+portal-call-async.added.rst` and `changelog.d/+portal-future-cancel.fixed.rst`.

## Verification
- **AC2 command:** passed (3436 passed, 118 skipped, 4 deselected, 5 xfailed, 0 failed, 94 s).
- **`tests/test_from_thread.py`:** 668 passed. I ran the new tests two more times (446 passed each time) to check for flakiness from timing.
- **FR8 test:** I ran it against the old `from_thread.py` and it fails there, as it should.
- **Snippet:** I ran it directly (Trio caller, asyncio portal); it printed `42`.

## Choices I made where the spec was unclear
- If the portal itself cancels the target (for example when it stops with `cancel_remaining=True`) and the caller was not cancelled, `call_async()` raises `concurrent.futures.CancelledError`, the same as `portal.call()`. The spec leaves this out of scope.
- Inside the target, the current async library is set to the portal's backend, so anyio and sniffio detect the portal's backend correctly even when the caller uses the other one.
- The callbacks scheduled with `run_sync_soon_from_thread()` drop any exception they raise. On Trio, an exception escaping such a callback would crash the event loop. The callbacks used here are internal and are not expected to raise.
- I wrote `.. versionadded:: 4.16.0` in the docstring, assuming the next release follows the latest documented one (4.15.1).
- The news fragments are named `+…` (no issue number yet), following the existing `+capacitylimiter-asyncio.fixed.rst`.

## Not verified
- Line lengths of the new code were checked by hand only.
- `docs/threads.rst` was not built with Sphinx.

Nothing was committed or pushed.

<!-- total_cost_usd=2.2284610000000002 duration_ms=751693 num_turns=44 -->
<!-- usage_from_result={"cache_creation": {"ephemeral_1h_input_tokens": 98810, "ephemeral_5m_input_tokens": 0}, "cache_creation_input_tokens": 98810, "cache_read_input_tokens": 3072345, "fallback_credit": null, "inference_geo": "global", "input_tokens": 88, "iterations": [{"cache_creation": {"ephemeral_1h_input_tokens": 467, "ephemeral_5m_input_tokens": 0}, "cache_creation_input_tokens": 467, "cache_read_input_tokens": 109609, "input_tokens": 2, "output_tokens": 1576, "type": "message"}], "output_tokens": 41158, "output_tokens_details": {"thinking_tokens": 15974}, "server_tool_use": {"web_fetch_requests": 0, "web_search_requests": 0}, "service_tier": "standard", "speed": "standard"} -->
<!-- usage_from_transcript={"claude-opus-5-5": {"cache_creation_input_tokens": 98810, "cache_read_input_tokens": 3072345, "calls": 42, "input_tokens": 88, "output_tokens": 1276}} -->
