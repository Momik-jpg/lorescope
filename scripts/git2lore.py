#!/usr/bin/env python3
"""Replay a git history into a Lore working copy, to try Lorescope on real projects.

Each first-parent git commit becomes one Lore revision (same message and author
e-mail; renames are recorded as Lore moves). Git LFS files must be checked out.

Usage:
  # create an empty Lore repository first, then:
  python3 scripts/git2lore.py <git-dir> <lore-workdir> range ROOT <commit>     # whole history up to <commit>
  python3 scripts/git2lore.py <git-dir> <lore-workdir> range <base> <commit>   # commits after <base>
  python3 scripts/git2lore.py <git-dir> <lore-workdir> jump <from> <to>        # one revision with the whole difference

Set LORE_BIN if `lore` is not on PATH.
"""
import subprocess, sys, os
if len(sys.argv) < 6 or sys.argv[3] not in ("range", "jump"):
    raise SystemExit(__doc__)
GIT, W = sys.argv[1], sys.argv[2]
LORE = os.environ.get("LORE_BIN", "lore")
def git(*a, binary=False):
    r = subprocess.run(["git", "-C", GIT, *a], capture_output=True)
    if r.returncode: raise SystemExit(r.stderr.decode())
    return r.stdout if binary else r.stdout.decode()
def lore(*a, check=True):
    r = subprocess.run([LORE, *a], cwd=W, capture_output=True, text=True)
    if check and r.returncode: raise SystemExit(f"lore {a} failed: {r.stdout}\n{r.stderr}")
    return r.stdout + r.stderr
def put(commit, path):
    dst = os.path.join(W, path); os.makedirs(os.path.dirname(dst) or W, exist_ok=True)
    open(dst, "wb").write(git("show", f"{commit}:{path}", binary=True))
def apply(parent, commit):
    if parent is None:
        files = git("ls-tree", "-r", "--name-only", commit).split("\n")
        changes = [("A", f) for f in files if f]
    else:
        changes = [l.split("\t") for l in git("diff", "--name-status", "-M", parent, commit).strip().split("\n") if l]
    plain, moves = [], []
    for ch in changes:
        st = ch[0]
        if st in ("A", "M", "T"):
            put(commit, ch[1]); plain.append(ch[1])
        elif st == "D":
            p = os.path.join(W, ch[1])
            if os.path.exists(p): os.remove(p)
            plain.append(ch[1])
        elif st.startswith("R"):
            old, new = ch[1], ch[2]
            os.makedirs(os.path.dirname(os.path.join(W, new)) or W, exist_ok=True)
            moves.append((old, new, st != "R100"))
        elif st.startswith("C"):
            put(commit, ch[2]); plain.append(ch[2])
    for old, new, mod in moves:
        o, n = os.path.join(W, old), os.path.join(W, new)
        os.replace(o, n)
        out = lore("stage", "move", old, new, check=False)
        if "1 moved" not in out: print("  move?", old, out.strip()[-160:])
        if mod: put(commit, new); plain.append(new)
    for i in range(0, len(plain), 200): lore("stage", *plain[i:i+200])
    msg, author = git("log", "-1", "--format=%s%n%ae", commit).strip().rsplit("\n", 1)
    out = lore("commit", msg, "--identity", author, check=False)
    if "Commit succeeded" not in out and "commit" not in out.lower():
        print("  commit output:", out.strip()[:200])
    lore("push")
    return len(changes), len(moves)
mode = sys.argv[3]
if mode == "range":
    base, end = sys.argv[4], sys.argv[5]
    commits = git("rev-list", "--first-parent", "--reverse", f"{base}..{end}" if base != "ROOT" else end).split()
    parent = None if base == "ROOT" else base
    for c in commits:
        n, m = apply(parent, c)
        print(f"{c[:7]} {n} files, {m} moves: {git('log','-1','--format=%s',c).strip()[:60]}")
        parent = c
elif mode == "jump":
    n, m = apply(sys.argv[4], sys.argv[5]); print(f"jump {n} files {m} moves")
