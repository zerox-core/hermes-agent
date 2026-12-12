"""One-shot desktop reader adapted from ZeroXCore a97f7d2a tools/hermes_workspace_digest.py."""

import sqlite3
import ctypes
import json
import os
from pathlib import Path, PurePosixPath
import re
import stat
import subprocess
import sys
import time


def git(root, *args, allow_missing=False):
    # Do not inherit Git discovery, index, config, transport, or trace overrides.
    env = {name: os.environ[name] for name in ("PATH", "SystemRoot", "WINDIR") if name in os.environ}
    env.update(
        GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull,
        GIT_ATTR_NOSYSTEM="1", GIT_OPTIONAL_LOCKS="0", GIT_TERMINAL_PROMPT="0",
        GIT_ALLOW_PROTOCOL="", GIT_NO_LAZY_FETCH="1", GIT_NO_REPLACE_OBJECTS="1",
        GIT_CEILING_DIRECTORIES=str(root.parent),
    )
    result = subprocess.run(
        ["git", "--no-pager", "-C", str(root),
         "-c", "core.fsmonitor=false", "-c", f"core.hooksPath={os.devnull}",
         "-c", "core.untrackedCache=false", "-c", "submodule.recurse=false",
         "-c", f"core.excludesFile={os.devnull}",
         "-c", "credential.interactive=false", *args],
        env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
        timeout=5, check=False, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    if allow_missing and result.returncode == 1:
        return None
    result.check_returncode()
    return result.stdout


def read_head(root):
    ref = git(root, "symbolic-ref", "--quiet", "HEAD", allow_missing=True)
    branch = ref.removeprefix(b"refs/heads/").rstrip(b"\n").decode("utf-8") if ref else None
    oid = git(root, "rev-parse", "--verify", "--quiet", "HEAD", allow_missing=True)
    if oid is None and branch:
        return branch, None, None
    if not oid:
        raise ValueError
    # Restrict the query to this object, without a log walk or message format.
    timestamp, head = git(root, "rev-list", "--no-walk=unsorted", "--timestamp",
                          oid.strip().decode("ascii"), "--").split()
    return branch, head.decode("ascii"), int(timestamp)


# Git status can rehash worktree files and run clean filters. Use only cached
# stat fields instead. Reject unknown --debug layouts rather than guessing.
INDEX_ENTRY = re.compile(
    rb"([0-7]+) ([a-f0-9]+) ([0-3])\t([^\0]+)\0"
    rb"  ctime: [^\n]+\n  mtime: (\d+):(\d+)\n"
    rb"  dev: [^\n]+\n  uid: [^\n]+\n  size: (\d+)\tflags: ([0-9a-f]+)\n"
)


def linked(info):
    return stat.S_ISLNK(info.st_mode) or bool(
        getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
    )


def local_storage(root):
    if os.name == "nt":
        if not re.fullmatch(r"[A-Za-z]:", root.drive):
            return False
        if any(":" in p or p.endswith((" ", ".")) for p in root.parts[1:]):
            return False
        # Query the DOS device namespace before touching a potentially mapped drive.
        kernel = ctypes.windll.kernel32
        device = ctypes.create_unicode_buffer(1024)
        return (
            bool(kernel.QueryDosDeviceW(root.drive, device, len(device)))
            and re.fullmatch(r"\\Device\\HarddiskVolume\d+", device.value, re.IGNORECASE) is not None
            and kernel.GetDriveTypeW(root.anchor) == 3  # DRIVE_FIXED
        )
    if not sys.platform.startswith("linux"):
        return False
    # Inspect kernel mount metadata before any lookup on the requested path.
    with open("/proc/self/mountinfo", "rb") as mounts:
        return linux_local_storage(root, mounts)


def linux_local_storage(root, mounts):
    local = {b"ext2", b"ext3", b"ext4", b"xfs", b"btrfs", b"tmpfs", b"overlay", b"zfs"}
    verified = False
    for line in mounts:
        fields, _, fs = line.partition(b" - ")
        fields = fields.split()
        if len(fields) < 6 or not fs.split():
            return False
        path = re.sub(rb"\\([0-7]{3})", lambda m: bytes([int(m[1], 8)]), fields[4])
        mount = PurePosixPath(os.fsdecode(path))
        if root in mount.parents:  # Nested mount inside the requested checkout
            return False
        if mount == root or mount in root.parents:
            if fs.split()[0] not in local or fields[3] != b"/":
                return False
            verified = True
    return verified


def validate_directory(root):
    if not root.is_absolute() or not root.name or ".." in root.parts or not local_storage(root):
        raise ValueError
    # Walk top down. Resolving the full path first could already cross a link.
    for directory in (*reversed(root.parents), root):
        info = directory.lstat()
        if linked(info) or not stat.S_ISDIR(info.st_mode):
            raise ValueError

def validate_root(root):
    validate_directory(root)
    gitdir = root / ".git"
    info = gitdir.lstat()
    if linked(info) or not stat.S_ISDIR(info.st_mode):
        raise ValueError

    # Check parents first. Never open gitfiles or alternate pointers.
    pointers = ("commondir", "objects/info/alternates", "objects/info/http-alternates")
    for name in ("HEAD", "config", "config.worktree", "index", "packed-refs",
                 "refs", "refs/heads", "objects", "objects/pack", "objects/info", *pointers):
        try:
            info = (gitdir / name).lstat()
        except FileNotFoundError:
            continue
        if linked(info) or name in pointers:
            raise ValueError


def metadata_changed(root, name, mode, seconds, nanos, size):
    if mode == b"160000":  # A gitlink is opaque. Never enter its worktree.
        return False
    relative = Path(os.fsdecode(name))
    if relative.anchor or ".." in relative.parts:
        raise ValueError
    path = root
    try:
        for part in relative.parts[:-1]:
            path = path / part
            if linked(path.lstat()):
                return True
        current = (path / relative.name).lstat()
    except (FileNotFoundError, NotADirectoryError):
        return True
    if mode == b"120000":
        if not stat.S_ISLNK(current.st_mode) and os.name != "nt":
            return True
    elif not stat.S_ISREG(current.st_mode) or (
        os.name != "nt" and bool(current.st_mode & stat.S_IXUSR) != (mode == b"100755")
    ):
        return True
    sec, ns = divmod(current.st_mtime_ns, 1_000_000_000)
    return current.st_size != size or sec != seconds or (nanos != 0 and ns != nanos)


def counts(root, head):
    tree = {}
    if head:
        for entry in git(root, "ls-tree", "-r", "-z", head).split(b"\0"):
            if entry:
                fields, name = entry.split(b"\t", 1)
                mode, _, oid = fields.split()
                tree[name] = mode, oid

    index = git(root, "ls-files", "--stage", "--debug", "-z")
    conflicts = set()
    deadline = time.monotonic() + 8
    staged = set()
    unstaged = set()
    pos = 0
    while pos < len(index):
        match = INDEX_ENTRY.match(index, pos)
        if not match:
            raise ValueError
        pos = match.end()
        mode, oid, stage, name, sec, ns, size, flags = match.groups()
        if time.monotonic() > deadline:
            raise TimeoutError
        flags = int(flags, 16)
        previous = tree.pop(name, None)
        if stage != b"0":
            conflicts.add(name)
        elif flags & 0x20000000:  # intent-to-add
            unstaged.add(name)
        else:
            if previous != (mode, oid):
                staged.add(name)
            if flags & 0x40008000:  # skip-worktree or assume-unchanged
                continue
            if metadata_changed(root, name, mode, int(sec), int(ns), int(size)):
                unstaged.add(name)
    return len(staged) + len(tree), len(unstaged), len(conflicts)


def git_report(root, since):
    validate_root(root)
    if git(root, "rev-parse", "--is-inside-work-tree", "--show-prefix") != b"true\n\n":
        raise ValueError
    branch, head, head_time = read_head(root)
    total = 0
    if head:
        total = len(git(root, "rev-list", "--max-count=101", f"--since=@{since}",
                        head, "--").splitlines())
    staged, modified, conflicts = counts(root, head)
    return {"branch": branch, "last": head_time, "recent": total, "staged": staged,
            "modified": modified, "conflicts": conflicts}


def codex_report(root, db, since, now):
    validate_directory(root)
    validate_directory(db.parent)
    for suffix in ("", "-wal", "-shm", "-journal"):
        try:
            info = Path(str(db) + suffix).lstat()
        except FileNotFoundError:
            if suffix:
                continue
            raise
        if linked(info) or not stat.S_ISREG(info.st_mode):
            raise ValueError
    db_conn = sqlite3.connect(db.as_uri() + "?mode=ro", uri=True, timeout=0.5)
    try:
        db_conn.execute("PRAGMA query_only=ON")
        db_conn.execute("PRAGMA trusted_schema=OFF")
        if not db_conn.execute("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='threads'").fetchone():
            raise ValueError
        def key(path):
            return os.path.normcase(os.path.normpath(path.removeprefix("\\\\?\\")))
        db_conn.create_function("folder_key", 1, key)
        count, latest = db_conn.execute(
            "SELECT COUNT(*), MAX(updated_at) FROM threads WHERE archived=0 "
            "AND updated_at BETWEEN ? AND ? AND cwd IS NOT NULL AND folder_key(cwd)=?",
            (since, now, key(str(root)))).fetchone()
        return {"sessions": count, "last": latest}
    finally:
        db_conn.close()


def report(root, hours, db=None):
    now = int(time.time())
    since = now - hours * 3600
    result = {"git": None, "codex": None}
    try:
        result["git"] = git_report(root, since)
    except (OSError, ValueError, subprocess.SubprocessError):
        pass
    if db:
        try:
            result["codex"] = codex_report(root, db, since, now)
        except (OSError, ValueError, sqlite3.Error):
            pass
    return result


if __name__ == "__main__":
    request = json.load(sys.stdin)
    home = request.get("codex")
    db_path = Path(home) / "state_5.sqlite" if home else None
    print(json.dumps(report(Path(request["path"]), request["hours"], db_path)))
