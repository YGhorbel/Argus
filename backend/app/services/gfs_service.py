import json
import logging
import re
import subprocess
from pathlib import Path

logger = logging.getLogger(__name__)

_PROJECT_ROOT = Path(__file__).resolve().parents[3]
_ANSI = re.compile(r"\x1b\[[0-9;]*m")


def run_gfs(args: list[str]) -> tuple[str, str]:
    """Run a gfs command from the project root. Returns (stdout, stderr). Raises on non-zero exit."""
    result = subprocess.run(
        ["gfs"] + args,
        capture_output=True,
        text=True,
        timeout=30,
        cwd=str(_PROJECT_ROOT),
    )
    if result.returncode != 0:
        detail = (result.stderr or result.stdout).strip()
        raise RuntimeError(f"gfs {' '.join(args)} failed (rc={result.returncode}): {detail}")
    return result.stdout, result.stderr


def get_status() -> dict:
    """Return parsed `gfs status --output json`."""
    stdout, _ = run_gfs(["status", "--output", "json"])
    return json.loads(stdout)


def _parse_log(text: str) -> list[dict]:
    text = _ANSI.sub("", text)
    commits: list[dict] = []
    current: dict | None = None
    for line in text.splitlines():
        if line.startswith("commit "):
            if current:
                commits.append(current)
            parts = line[7:].split(" ", 1)
            hash_val = parts[0].strip()
            branches: list[str] = []
            is_head = False
            if len(parts) > 1:
                for ref in parts[1].strip("()").split(", "):
                    ref = ref.strip()
                    if ref.startswith("HEAD -> "):
                        branches.append(ref[8:])
                        is_head = True
                    elif ref != "HEAD":
                        branches.append(ref)
            current = {
                "hash": hash_val[:7],
                "full_hash": hash_val,
                "branch": branches[0] if branches else "main",
                "is_head": is_head,
                "author": "",
                "date": "",
                "message": "",
            }
        elif line.startswith("Author: ") and current:
            current["author"] = line[8:].strip()
        elif line.startswith("Date:") and current:
            current["date"] = line[5:].strip()
        elif line.startswith("    ") and current:
            msg = line[4:].strip()
            if msg:
                current["message"] = (current["message"] + " " + msg).strip()
    if current:
        commits.append(current)
    return commits


def _is_detached(branch: str) -> bool:
    """True when current_branch is a full commit hash (detached HEAD)."""
    return len(branch) > 20 and all(c in "0123456789abcdef" for c in branch.lower())


def get_log(n: int = 50) -> list[dict]:
    """Return parsed gfs log. Reads whatever HEAD is currently pointing at."""
    try:
        stdout, _ = run_gfs(["log", "-n", str(n), "--full-hash"])
        return _parse_log(stdout)
    except Exception as e:
        logger.warning(f"GFS log failed: {e}")
        return []


def checkout(ref: str) -> dict:
    """Run `gfs checkout <ref>`. Returns new status dict."""
    run_gfs(["checkout", ref])
    return get_status()


def commit(message: str) -> str | None:
    """Run `gfs commit -m <message>`. Returns 7-char hash or None."""
    try:
        ensure_on_main()
        stdout, _ = run_gfs(["commit", "-m", message])
        clean = _ANSI.sub("", stdout)
        for line in reversed(clean.splitlines()):
            m = re.match(r"\[[\w/\-]+\]\s+([0-9a-f]{7,})\s+", line.strip())
            if m:
                return m.group(1)[:7]
        return None
    except Exception as e:
        logger.warning(f"GFS commit failed (non-fatal): {e}")
        return None


def ensure_on_main() -> None:
    """If in detached HEAD mode, checkout main so commits land on the branch."""
    try:
        status = get_status()
        branch = status.get("current_branch", "main")
        if _is_detached(branch):
            logger.info("Detached HEAD detected — switching back to main before commit")
            run_gfs(["checkout", "main"])
    except Exception as e:
        logger.warning(f"ensure_on_main failed (non-fatal): {e}")


def ensure_initial_commit() -> None:
    """If the GFS log is empty, create the initial empty-schema commit."""
    try:
        log = get_log(n=1)
        if not log:
            logger.info("GFS log is empty — creating initial commit")
            commit("initial: empty schema")
            logger.info("GFS initial commit created")
    except Exception as e:
        logger.warning(f"GFS ensure_initial_commit failed (non-fatal): {e}")


def schema_diff(hash_a: str, hash_b: str) -> dict:
    """Run `gfs schema diff <hash_a> <hash_b> --json`. Falls back to --pretty if --json unsupported."""
    try:
        stdout, _ = run_gfs(["schema", "diff", hash_a, hash_b, "--json"])
        return json.loads(stdout)
    except Exception as e:
        logger.warning(f"gfs schema diff --json failed: {e}. Trying --pretty fallback.")
        try:
            stdout, _ = run_gfs(["schema", "diff", hash_a, hash_b])
            return {"raw": stdout, "added_columns": [], "removed_columns": []}
        except Exception as e2:
            logger.warning(f"gfs schema diff fallback also failed: {e2}")
            return {"raw": "", "added_columns": [], "removed_columns": []}


def schema_show(hash_ref: str) -> dict:
    """Run `gfs schema show <ref> --json`. Returns parsed schema."""
    try:
        stdout, _ = run_gfs(["schema", "show", hash_ref, "--json"])
        return json.loads(stdout)
    except Exception as e:
        logger.warning(f"gfs schema show failed: {e}")
        return {}
