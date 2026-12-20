I've added `-e, --exclude <pathspec>` to `git changelog`. The new tests and the rest of the suite pass, except the 6 git-browse tests the spec says fail at the starting commit. The repo's own consistency check still fails on the changelog because its man pages couldn't be rebuilt (details below).

**Files changed**
- **`bin/git-changelog`**:
  - **Parsing:** `-e`/`--exclude` takes the next argument and can be repeated anywhere among the options. Each value is kept in a list and handed to git exactly as given, so the shell never expands wildcards and never splits at spaces.
  - **Filtering:** with the option, only the commit-listing step in `_fetchCommitRange` changes. The tag headings and the existing changelog appended at the end are untouched.
  - **Missing value:** `--exclude` with no value or an empty one prints `ERROR:  --exclude requires a pathspec` and exits 1 before any file is created or any editor opens.
  - **Without the option:** every git command is built exactly as before.
  - **Usage message:** `-h` gains one line, and no existing line moves.
- **`man/git-changelog.md`**: documents the option, says it can be given more than once, and adds an example.
- **`tests/git-changelog.bats`** (new, 16 tests), covering:
  - the cases the spec lists: mixed commits kept, delete-only commits left out, a move from `docs/` to `src/` kept;
  - `docs` and `docs/` giving the same result;
  - repeated `-e`/`--exclude` in any order and position;
  - `'*.md'` with `README.md` in the current folder, and `'my docs'`;
  - a pathspec that matches nothing giving identical output;
  - headings kept, including an empty tag section (checked byte for byte against a written file);
  - every commit left out;
  - `--start-tag`, `--final-tag`, `--start-commit`, `--tag`;
  - `changelog.format` with `--no-merges` on a merged history;
  - the existing changelog appended unfiltered, and writing to a named file;
  - the error cases, with no file written and no editor run;
  - the `-h` line.

**Verification**
- `bats tests/git-changelog.bats`: 16/16 pass.
- `bats tests`: 92 tests, and the only failures are the 6 declared ones ("works with linux and github/gitlab/bitbucket" in `git-browse.bats` and `git-browse-ci.bats`).
- **Unchanged without the option:** I built the original and the new script with the same helpers the install adds and compared them on a test repo with tags, a merge and an existing `History.md`. Both standard output and the written file were identical in 13 modes: default, `--list`, `--all`, `--all --list`, `--tag`, `--start-tag`, `--final-tag`, start+final, `--start-commit`, `--no-merges`, `--merges-only`, `--prune-old`, and a combined case. The `-h` output differs only by the added line.
- `shellcheck bin/git-changelog`: same 94 lines of output before and after, so no new warnings. The CI command `shellcheck --severity=error` is also clean.

**Choices I made where the spec left room**
- The error exits with status 1 and doesn't print the usage text, like the command's `--start-tag` errors.
- Paths are matched from the top of the work tree.
- Git normally drops whole side branches when it filters history by path. I turned that off so the ordinary commits on both branches of a merge are judged the same way (spec FR1).
- When `--exclude` is used with merges, a merge that brings in real changes is still listed. The spec puts merge listing out of scope.

**Open**
- `man/git-changelog.1` and `.html` were not regenerated because `ronn` isn't installed (the spec allows this). Because of that, `./check_integrity.sh changelog` fails with "git-changelog.md is newer" until someone runs `make man/git-changelog.{1,html}`.
- Running `check_integrity.sh` also reset the modification time of every unchanged tracked file. No content changed, and `git status` shows only my three files.
- Shell completion was not updated (optional in the spec).
- The tests use the system bash 5.2. I stayed with what bash 3.2 supports (`+=` on arrays and the safe empty-array expansion), but couldn't run anything under 3.2 itself.

<!-- total_cost_usd=0.8632087999999999 duration_ms=159087 num_turns=15 -->
<!-- usage_from_result={"cache_creation": {"ephemeral_1h_input_tokens": 54263, "ephemeral_5m_input_tokens": 0}, "cache_creation_input_tokens": 54263, "cache_read_input_tokens": 647724, "fallback_credit": null, "inference_geo": "global", "input_tokens": 30, "iterations": [{"cache_creation": {"ephemeral_1h_input_tokens": 281, "ephemeral_5m_input_tokens": 0}, "cache_creation_input_tokens": 281, "cache_read_input_tokens": 65248, "input_tokens": 2, "output_tokens": 1498, "type": "message"}], "output_tokens": 14972, "output_tokens_details": {"thinking_tokens": 4634}, "server_tool_use": {"web_fetch_requests": 0, "web_search_requests": 0}, "service_tier": "standard", "speed": "standard"} -->
<!-- usage_from_transcript={"claude-opus-5-5": {"cache_creation_input_tokens": 54263, "cache_read_input_tokens": 647724, "calls": 15, "input_tokens": 30, "output_tokens": 133}} -->
