cat > .r05p.py <<'PY'
import anyio
from anyio.from_thread import start_blocking_portal

class MyBase(BaseException):
    pass

class MyErr(Exception):
    pass

async def tgt_base():
    try:
        await anyio.sleep(10)
    finally:
        raise MyBase("cleanup")

async def tgt_err():
    try:
        await anyio.sleep(10)
    finally:
        raise MyErr("cleanup")

async def caller(portal, tgt):
    with anyio.move_on_after(0.1):
        await portal.call_async(tgt, abandon_on_cancel=True)
    await anyio.sleep(0.3)
    try:
        r = await portal.call_async(lambda: 42)
        return "second call -> %r" % (r,)
    except BaseException as e:
        return "second call raised %s: %s" % (type(e).__name__, e)

for pb in ("asyncio", "trio"):
    for cb in ("asyncio", "trio"):
        for name, tgt in (("BaseException", tgt_base), ("Exception", tgt_err)):
            exit_info = "clean"
            try:
                with start_blocking_portal(pb) as portal:
                    res = anyio.run(caller, portal, tgt, backend=cb)
            except BaseException as e:
                exit_info = "portal exit raised %s: %r" % (type(e).__name__, e)
            print(pb, "portal /", cb, "caller /", name, ":", res, "|", exit_info)
PY
.venv/bin/python .r05p.py
rm -f .r05p.py
