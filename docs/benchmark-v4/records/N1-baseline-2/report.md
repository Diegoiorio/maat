I added `BlockingPortal.call_async()` and fixed the blocking `Future.cancel()`. The full test suite passes with the AC2 command: 3424 passed, 0 failed, in 1 min 49 s. Ruff, mypy and pre-commit are not installed, so the lint and type checks were not run.

## What I changed

**`src/anyio/from_thread.py`**
- **New method:** `await portal.call_async(func, *args, abandon_on_cancel=False)`, typed like `call()` and with a docstring. Nothing it does blocks either thread:
  - The caller first checks that the portal is running and not on its own thread, which gives the FR9 `RuntimeError`. It also returns immediately if the caller is already cancelled.
  - It then hands the call to the portal's loop without waiting, and waits on an anyio `Event` in its own loop. When the target finishes, the portal sets that event, again without waiting.
  - The target runs as a normal task in the portal's task group, inside a `CancelScope`.
- **Context variables:** the target runs in a copy of the caller's context. The one exception is sniffio's "current async library" variable, which is set to the portal's backend so that library code inside the target sees the right backend.
- **Cancellation:** if the caller is cancelled, the portal is told to cancel the target's scope, without waiting. If the target hasn't started yet, it never runs.
  - By default the caller then waits (shielded) for the target to finish. If the target ended with a non-cancellation error, the caller raises that error; otherwise the caller's own cancellation carries on.
  - With `abandon_on_cancel=True` the caller's cancellation carries on at once, and whatever the target does afterwards is discarded.
- **FR8 fix:** the `Future.cancel()` callback of `start_task_soon()` now sends the cancel request without waiting, instead of using the blocking `run_sync`. It also no longer fails if the task has already finished.

**Backends**
- I added `AsyncBackend.run_sync_soon_from_thread(func, args, token)`, which schedules a function in an event loop without waiting and raises `RunFinishedError` if the loop has finished.
- It is a regular method, not an abstract one, so third-party backends don't break. Its default raises `NotImplementedError`.
- asyncio uses `call_soon_threadsafe` with a fresh context; Trio uses `TrioToken.run_sync_soon`.

**Tests, in `tests/test_from_thread.py`**
- New test classes cover FR1–FR9: `TestBlockingPortalCallAsync`, `TestBlockingPortalCallAsyncThreads` and `TestStartTaskSoonCancel`.
- The caller side runs on all four test backends (asyncio, uvloop, asyncio+eager, Trio). The portal side runs on asyncio and Trio, both from `start_blocking_portal()` and from `async with BlockingPortal()` in a loop run by another thread.
- One test runs an asyncio caller thread, a Trio caller thread and a plain `portal.call()` thread on the same portal at once.

**Docs and changelog (optional per the spec)**
- A new section in `docs/threads.rst` with the snippet `docs/snippets/threads/call_async.py`.
- Two changelog fragments: `changelog.d/+portal-call-async.added.rst` and `changelog.d/+portal-future-cancel.fixed.rst`.

## What I verified
- **New tests:** 434 runs, all pass.
- **Whole `tests/test_from_thread.py` after my last edits:** 656 passed, 4 skipped, 1 xfailed.
- **FR8 test catches the old bug:** with the original `from_thread.py` restored, both of its "portal busy" cases fail; with the fix they pass.
- **Full suite (AC2 command):** the result above. This run started just before a few small final edits: removing a useless `del`, an unused test variable and an unneeded `type: ignore`, and splitting one long line. I re-ran `test_from_thread.py` afterwards and it passes.
- **Docs snippet:** running it prints the expected output (an asyncio portal called from Trio).
- **Lint:** I checked that no added line is over 88 characters and that both files compile.

## Choices I made and open points
- **Target cancelled without the caller being cancelled:** for example, the portal is stopped with `cancel_remaining=True`. `call_async()` then raises `concurrent.futures.CancelledError`, the same as `portal.call()`. The spec leaves this case out of scope.
- **Portal loop already gone:** if the caller is cancelled and the cancel request can't be delivered because the portal's loop has finished, the caller stops waiting and its cancellation carries on, so it can't hang.
- **Version number:** the docstring says `versionadded:: 4.16.0`, assuming the next release follows 4.15.1.
- **Timing in tests:** a few tests use wall-clock limits, such as "`cancel()` returns within 0.3 s while the portal is blocked for 0.6 s". A very overloaded machine could make them flaky.

<!-- total_cost_usd=1.8998238000000003 duration_ms=508001 num_turns=37 -->
<!-- usage_from_result={"cache_creation": {"ephemeral_1h_input_tokens": 83348, "ephemeral_5m_input_tokens": 0}, "cache_creation_input_tokens": 83348, "cache_read_input_tokens": 2335159, "fallback_credit": null, "inference_geo": "global", "input_tokens": 72, "iterations": [{"cache_creation": {"ephemeral_1h_input_tokens": 961, "ephemeral_5m_input_tokens": 0}, "cache_creation_input_tokens": 961, "cache_read_input_tokens": 93653, "input_tokens": 2, "output_tokens": 1770, "type": "message"}], "output_tokens": 38286, "output_tokens_details": {"thinking_tokens": 16578}, "server_tool_use": {"web_fetch_requests": 0, "web_search_requests": 0}, "service_tier": "standard", "speed": "standard"} -->
<!-- usage_from_transcript={"claude-opus-5-5": {"cache_creation_input_tokens": 83348, "cache_read_input_tokens": 2335159, "calls": 35, "input_tokens": 72, "output_tokens": 491}} -->
