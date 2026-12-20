echo "BlockingPortal() lines added in tests:"
git diff --cached -- tests | grep -c '^+.*BlockingPortal()'
echo "call_async tests collected:"
.venv/bin/python -m pytest -p no:cacheprovider -q --co tests/test_from_thread.py -k "CallAsync or cancel_while_busy" 2>&1 | tail -3
