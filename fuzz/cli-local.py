#!/usr/bin/env python3
# ABOUTME: Runs the Ploplet CLI on odd files, folders, saved records,
# ABOUTME: addresses and argument lists, and reports each crash and hang.
"""Runs the Ploplet CLI on odd files, folders, arguments and environments.

Usage: python3 fuzz/cli-local.py <seed> <argv-runs> [--real]

Each tree runs first as a dry run. With --real, a tree that passes the dry
run also publishes to the server that PLOPLET_URL names. A run is a finding
when its output looks like an uncaught error, when its exit code is not 0 or
1, or when it does not end in time. The exit code is 1 with a finding.
"""
import json
import os
import random
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import time
import uuid

CLI = os.path.join(
    os.path.dirname(os.path.abspath(__file__)), "..", "cli", "ploplet.mjs"
)
REAL = "--real" in sys.argv
LIMIT = 40
FINDING = re.compile(
    r"^undefined$|Cannot read|is not a function|is not iterable|not defined"
    r"|Unexpected token|TypeError|RangeError|URIError|SyntaxError|ReferenceError"
    r"|node:internal|\n\s+at |Maximum call stack|circular|Invalid URL|ERR_"
    r"|out of memory|\[object (Object|Function|Array|Undefined)\]|NaN|Infinity"
    r"|\(node:",
    re.M,
)
base = tempfile.mkdtemp(prefix="cli-fuzz-local-")
findings = []
runs = 0


def build(files=(), dirs=(), links=(), fifos=(), sockets=(), modes=()):
    """A fresh folder: files map to text, a tuple of bytes, or a size."""
    tree = tempfile.mkdtemp(prefix="tree-", dir=base)
    for name in dirs:
        os.makedirs(os.path.join(tree, name), exist_ok=True)
    for name, body in (files or {}).items():
        path = os.path.join(tree, name)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        if isinstance(body, tuple):
            with open(path, "wb") as f:
                f.write(body[0])
        elif isinstance(body, int):
            with open(path, "wb") as f:
                f.truncate(body)
        elif isinstance(body, bytes):
            with open(path, "wb") as f:
                f.write(body)
        else:
            with open(path, "w", encoding="utf-8", errors="surrogateescape") as f:
                f.write(body)
    for name, target in links:
        os.symlink(target, os.path.join(tree, name))
    for name in fifos:
        os.mkfifo(os.path.join(tree, name))
    for name in sockets:
        import socket
        s = socket.socket(socket.AF_UNIX)
        s.bind(os.path.join(tree, name))
        s.close()
    for name, mode in modes:
        os.chmod(os.path.join(tree, name), mode)
    return tree


def run(label, args, env=None, cwd=None, stdin=None):
    """One command. Prints a line when the output looks like an uncaught error."""
    global runs
    runs += 1
    home = tempfile.mkdtemp(prefix="home-", dir=base)
    full = dict(os.environ, PLOPLET_URL="http://127.0.0.1:9", PLOPLET_HOME=home)
    for key in list(full):
        if key == "PLOPLET_WRITE_TOKEN":
            del full[key]
    full.update(env or {})
    start = time.time()
    try:
        done = subprocess.run(
            ["node", CLI, *args], env=full, capture_output=True, text=True,
            timeout=LIMIT, errors="replace", cwd=cwd, input=stdin,
        )
        out, err, code = done.stdout, done.stderr, done.returncode
        problem = None if code in (0, 1) else f"exit code {code}"
    except subprocess.TimeoutExpired as error:
        out = (error.stdout or b"").decode("replace")
        err = (error.stderr or b"").decode("replace")
        code, problem = "timeout", f"no end after {LIMIT} s"
    took = time.time() - start
    hit = FINDING.search(err) or FINDING.search(out)
    while hit and hit.group(0) in args:
        # The command repeats an argument in its message. That is no error.
        rest_out, rest_err = out[hit.end():], err[hit.end():]
        out, err = rest_out, rest_err
        hit = FINDING.search(rest_err) or FINDING.search(rest_out)
    if hit and not problem:
        problem = f"output looks like an uncaught error: {hit.group(0)!r}"
    if problem:
        findings.append(label)
        print(f"\nFINDING {label}: {problem} (code={code}, {took:.1f}s)")
        print("   args:", " ".join(repr(a)[:90] for a in args)[:400])
        if env:
            print("   env:", {k: v[:80] for k, v in env.items()})
        for line in (err + out).splitlines()[:12]:
            print("   | " + line[:220].replace(base, "$B"))
    shutil.rmtree(home, ignore_errors=True)
    return code, out, err


def sha_note(line):
    print(line[:200])


def trees():
    """Yields (label, tree, extra args)."""
    outside = tempfile.mkdtemp(prefix="outside-", dir=base)
    with open(outside + "/secret.txt", "w") as f:
        f.write("outside")
    cases = [
        ("symlink loop", dict(links=[("a", "b"), ("b", "a"), ("index.html", "a")])),
        ("self symlink", dict(links=[("s", "s"), ("index.html", "s")])),
        ("dangling symlink", dict(links=[("index.html", "nope")])),
        ("symlink to /dev/null", dict(links=[("index.html", "/dev/null")])),
        ("symlink to outside folder", dict(links=[("index.html", outside)])),
        ("symlink to outside file", dict(links=[("x.txt", outside + "/secret.txt")])),
        ("fifo", dict(fifos=["index.html"])),
        ("fifo beside text", dict(files={"index.html": "hi"}, fifos=["pipe"])),
        ("socket", dict(sockets=["sock"], files={"index.html": "hi"})),
        ("unreadable subfolder", dict(files={"index.html": "hi", "sub/x.txt": "x"},
                                   modes=[("sub", 0)])),
        ("unreadable file", dict(files={"index.html": "hi", "x.txt": "x"},
                                 modes=[("x.txt", 0)])),
        ("empty file", dict(files={"index.html": ""})),
        ("only a byte order mark", dict(files={"index.html": "﻿"})),
        ("nul bytes in text", dict(files={"index.html": "a\x00b"})),
        ("bad utf-8 md", dict(files={"index.html": "hi", "a.md": (b"\xff\xfe\x80bad",)})),
        ("bad utf-8 json", dict(files={"a.json": (b'{"a":"\xe2\x82"}',)})),
        ("utf-16 text", dict(files={"a.txt": "hi".encode("utf-16")})),
        ("utf-16 html", dict(files={"index.html": "<h1>é</h1>".encode("utf-16")})),
        ("bad utf-8 js", dict(files={"index.html": "hi", "a.js": (b"\x80\x81",)})),
        ("bad utf-8 css", dict(files={"index.html": "hi", "a.css": (b"\xc3(",)})),
        ("garbage media", dict(files={"index.html": "hi", **{
            f"a.{ext}": (os.urandom(300),) for ext in
            ["png", "jpg", "jpeg", "gif", "webp", "avif", "pdf", "mp4", "webm",
             "PNG", "PDF", "Jpeg"]}})),
        ("medium media", dict(files={"a.png": (os.urandom(40000),)})),
        ("inline limit", dict(files={"a.txt": "x" * 30720})),
        ("inline limit plus one", dict(files={"a.txt": "x" * 30721})),
        ("version limit", dict(files={"a.bin": 20 * 1024 * 1024})),
        ("version limit plus one", dict(files={"a.bin": 20 * 1024 * 1024 + 1})),
        ("one hundred files", dict(files={**{f"f{i}.txt": "x" for i in range(99)},
                                         "index.html": "hi"})),
        ("one hundred and one files", dict(files={**{f"f{i}.txt": "x" for i in range(100)},
                                               "index.html": "hi"})),
        ("empty folder", dict()),
        ("folder of folders", dict(dirs=["a/b", "c"], files={"a/b/.x": "x"})),
        ("only hidden files", dict(files={".env": "x", ".git/config": "y"})),
        ("node_modules", dict(files={"node_modules/x/index.js": "x"})),
        ("index.html is a folder", dict(dirs=["index.html"], files={"index.html/x.txt": "x"})),
        ("no entry", dict(files={"a.txt": "x", "b.txt": "y"})),
        ("two markdown files", dict(files={"a.md": "# A", "b.md": "# B"})),
        ("index.htm only", dict(files={"index.htm": "hi"})),
        ("INDEX.HTML", dict(files={"INDEX.HTML": "hi"})),
        ("deep nesting", dict(files={"/".join("d" * 1 for _ in range(300)) + "/x.txt": "x",
                                     "index.html": "hi"})),
        ("path over 512", dict(files={"/".join("d" * 200 for _ in range(3)) + "/x.txt": "x",
                                     "index.html": "hi"})),
        ("long name", dict(files={"n" * 251 + ".txt": "x", "index.html": "hi"})),
        ("long name no extension", dict(files={"n" * 255: "x", "index.html": "hi"})),
        ("name of 255 characters", dict(files={"\U00010000" * 63 + "abc": "x", "index.html": "hi"})),
        ("nfd and nfc", dict(files={"é.txt": "a", "é.txt": "b", "index.html": "hi"})),
        ("nfd only", dict(files={"é.txt": "a", "index.html": "hi"})),
        ("case pair", dict(files={"A.txt": "a", "a.txt": "b", "index.html": "hi"})),
        ("sensitive names", dict(files={
            "index.html": "hi", "id_rsa": "x", "server.pem": "x", "secrets.yaml": "x",
            "keys/a.txt": "x", "token.txt": "x", "credentials.json": "x",
            "apikey.txt": "x", "private.key": "x", "nested/tokens/b.csv": "x",
            "mykeys.md": "x", "monkey.txt": "not sensitive", "token": "x",
            "a.env": "x", "env.txt": "x", ".env.local": "x"})),
    ]
    names = [
        "-", "--json", "--help", "-h", "--version", "-v", "constructor", "__proto__",
        "toString", "hasOwnProperty", "valueOf", "index.html ", " index.html",
        "a\U0001f680.txt", "\U0001f1ef\U0001f1f5.txt", " .txt", "­.txt",
        "‍.txt", "︭.txt",
        "\\.txt", "?.txt", "#.txt", "%.txt", "\t.txt", "\x7f.txt", "\x85.txt",
        "\\txt", "ﬁ.txt", "ß.txt", "İ.txt", "ǅ.txt", "①.txt", "𝕏.txt",
        "𐐀.txt", "ﬃ.md", "\U000e0100.txt", "a.txt ", "a .txt", "..a", "...", "a..",
        "a.", "a,b;c.txt", "a'b.txt", 'a"b.txt', "a`b`.txt", "a$(x).txt", "a b c.txt",
        "a+b=c&d.txt", "a@d.txt", "a!~^.txt", "a|b.txt", "a*b.txt", "a{b}.txt", "a[b].txt",
        "נ.txt", "יִ.txt", "ا.txt", "ー.txt", "ア.txt", "ㄱ.txt", "ᄀ.txt", "ｱ.txt",
        "\U0001f600\U0001f3fb.txt", "\U00011000.txt", "\U000e0001.txt", "﻿a.txt",
        "a﻿.txt", "\x1c.txt", "​.txt", "⁠.txt",
        "️.txt", "ّ.txt", "ᜠ.txt", "가.txt", "\U0001f3fb.txt",
    ]
    for name in names:
        cases.append((f"name {name!r}", dict(files={"index.html": "hi", name: "x"})))
        cases.append((f"single name {name!r}", dict(files={name: "# one"})))
    for label, spec in cases:
        modes = spec.pop("modes", [])
        tree = build(**spec, modes=modes)
        try:
            yield label, tree, []
            if label.startswith("sensitive"):
                yield label + " with flag", tree, ["--include-sensitive"]
        finally:
            # A folder that nobody can read stops the removal of the tree.
            for name, mode in modes:
                os.chmod(os.path.join(tree, name), 0o700)
            shutil.rmtree(tree, ignore_errors=True)


def main():
    seed = int(sys.argv[1])
    argv_runs = int(sys.argv[2])
    print("== trees ==")
    published = 0
    for label, tree, extra in trees():
        code, out, err = run("dry " + label, [tree, "--dry-run", "--json", *extra])
        if REAL and code == 0 and not extra and label in REAL_TREES:
            published += 1
            run("real " + label, [tree, *extra])
    print(f"== sources ==")
    for label, source, env in [
        ("missing", base + "/nope", {}),
        ("dot folder", ".", {}),
        ("dev null", "/dev/null", {}),
        ("proc version", "/proc/version", {}),
        ("proc self", "/proc/self", {}),
        ("root", "/", {}),
        ("cli itself", CLI, {}),
        ("empty text", "", {}),
        ("slash only", "/", {}),
        ("double slash", "//", {}),
        ("dot slash", "./", {}),
        ("trailing slash on file", CLI + "/", {}),
        ("folder link", base + "/../" + os.path.basename(base), {}),
        ("very long path", base + "/" + "x" * 5000, {}),
        ("nul-like", base + "/\x01", {}),
        ("bad utf-8 arg", base + "/\udcff\udcfe", {}),
        ("emoji arg", base + "/😀", {}),
    ]:
        run("source " + label, [source, "--dry-run"], env)
    print("== environment ==")
    file = base + "/afile"
    with open(file, "w") as f:
        f.write("x")
    unwritable = base + "/nowrite"
    os.makedirs(unwritable)
    os.chmod(unwritable, 0o500)
    record = str(uuid.uuid4())
    bad_records = {
        "empty.json": "", "null.json": "null", "array.json": "[1,2]",
        "number.json": "1", "string.json": '"s"', "broken.json": "{",
        "deep.json": '{"x":' + "[" * 100000 + "]" * 100000 + "}",
        "nofields.json": "{}", "wrongtypes.json":
            '{"url":5,"write_token":{},"version":"1","expires_at":[]}',
        "badurl.json": '{"url":"not a url","write_token":"plp_w_x","version":1}',
        "other.json": '{"url":"https://other.example/aaaa-bbbb-cccc-dddd",'
                      '"write_token":"plp_w_x","version":1}',
        "good.json": json.dumps({
            "url": "http://127.0.0.1:9/aaaa-bbbb-cccc-dddd",
            "write_token": "plp_w_" + "a" * 40, "version": 3,
            "expires_at": "2029-01-01T00:00:00Z", "verified": True}),
        "huge.json": '{"url":"http://127.0.0.1:9/aaaa-bbbb-cccc-dddd","write_token":"'
                     + "a" * 3000000 + '","version":1}',
        "circular.json": '{"url":"http://127.0.0.1:9/aaaa-bbbb-cccc-dddd",'
                         '"write_token":"plp_w_a","version":1,"self":{"self":1}}',
        "proto.json": '{"__proto__":{"url":"http://127.0.0.1:9/aaaa-bbbb-cccc-dddd"},'
                      '"write_token":"plp_w_a","version":1,"url":"http://127.0.0.1:9/aaaa-bbbb-cccc-dddd"}',
        "emoji.json": '{"url":"http://127.0.0.1:9/aaaa-bbbb-cccc-dddd","version":"😀"}',
    }
    for name, body in bad_records.items():
        for name2 in (name, record + ".json", "notanid.json"):
            home = base + "/home-" + re.sub(r"\W", "_", name) + "-" + name2[:8]
            os.makedirs(home, exist_ok=True)
            with open(home + "/" + name2, "w") as f:
                f.write(body)
            for args in (["list", "--json"], ["export", "aaaa-bbbb-cccc-dddd", "--json"],
                         ["extend", "aaaa-bbbb-cccc-dddd"],
                         ["delete", "http://127.0.0.1:9/aaaa-bbbb-cccc-dddd"],
                         [CLI, "--dry-run", "--update", "aaaa-bbbb-cccc-dddd"]):
                run(f"record {name}:{name2[:8]} {args[0]}",
                    args, {"PLOPLET_HOME": home})
    os.makedirs(base + "/dirjson/" + record + ".json")
    run("record is a folder", ["list"], {"PLOPLET_HOME": base + "/dirjson"})
    run("home is a file", ["list"], {"PLOPLET_HOME": file})
    run("home under a file", ["list"], {"PLOPLET_HOME": file + "/x"})
    run("home unwritable", [CLI, "--dry-run"], {"PLOPLET_HOME": unwritable})
    run("home empty", ["list"], {"PLOPLET_URL": "http://127.0.0.1:9", "PLOPLET_HOME": ""})
    run("home relative", ["list"], {"PLOPLET_HOME": "rel-home", "PLOPLET_URL": "http://127.0.0.1:9"},
        cwd=base)
    run("home proc", ["list"], {"PLOPLET_HOME": "/proc/self/fd"})
    run("home dev null", ["list"], {"PLOPLET_HOME": "/dev/null"})
    for url in [
        "", "x", "http://", "http:///", "http://[::1]:9", "http://u:p@127.0.0.1:9",
        "http://127.0.0.1:9/base/path", "ftp://127.0.0.1", "http://127.0.0.1:99999",
        "HTTP://127.0.0.1:9", "http://ño.example", "http://127.0.0.1:9/?x=1#f",
        "http://é.com", "   http://127.0.0.1:9   ", "http://127.0.0.1:9///",
        "/", "//", "http://127.0.0.1:9/\n", "http://%41.example", "http://[::1]",
        "http://0.0.0.0:9", "http://255.255.255.255:9", "http://127.1:9",
        "file:///tmp", "javascript:alert(1)", "http://", "http:example.com",
        "https://example.com:80x", "http://example.com:" + "1" * 400,
        "http://" + "a" * 3000,
    ]:
        run(f"url {url!r}", ["list"], {"PLOPLET_URL": url})
        run(f"url dry {url!r}", [CLI, "--dry-run"], {"PLOPLET_URL": url})
    for token in ["", " ", "plp_w_" + "a" * 5000, "a\nb", "0", "null"]:
        run(f"token {token[:12]!r}", ["extend", "http://127.0.0.1:9/aaaa-bbbb-cccc-dddd"],
            {"PLOPLET_WRITE_TOKEN": token})
    print("== arguments ==")
    tokens = [
        "--dry-run", "--json", "--extend", "--include-sensitive", "--title", "--update",
        "--entry", "--retry-key", "--help", "-h", "--version", "-v", "list", "extend",
        "delete", "export", "-", "--", "-x", "--x", "=", "--=", "--title=", "--entry=",
        "--retry-key=", "--update=", "--title= ", "index.html", "constructor", "__proto__",
        "toString", "aaaa-bbbb-cccc-dddd", str(uuid.uuid4()),
        "http://127.0.0.1:9/aaaa-bbbb-cccc-dddd", "http://other.example/aaaa-bbbb-cccc-dddd",
        "x" * 5000, "\U0001f600", "0", "-1", "1e9", "NaN", "0x10", "a b", "a\tb",
        "--UPDATE", "--Title", "--dry_run", "--dryrun", "--json=1", "-n", "--no",
        "/index.html", "../index.html", "index.html/", "docs", "docs/",
        str(uuid.uuid4()).replace("-", "_"), "a" * 32, "a" * 129, "a" * 128, "a" * 31,
    ]
    tree = build(files={"index.html": "hi", "docs/a.md": "# a", "x.png": (b"\x89PNG",)})
    rng = random.Random(seed)
    for i in range(argv_runs):
        n = rng.choice([1, 1, 2, 2, 3, 3, 4, 6, 9])
        args = [rng.choice(tokens + [tree, "docs"]) for _ in range(n)]
        if rng.random() < 0.7 and tree not in args:
            args.insert(rng.randrange(len(args) + 1), tree)
        run(f"argv {i}", args)
    print(f"done: {runs} runs, {len(findings)} findings")
    for name in findings:
        print("  -", name[:120].replace(base, "$B"))
    shutil.rmtree(base, ignore_errors=True)
    sys.exit(1 if findings else 0)


REAL_TREES = set()


if __name__ == "__main__":
    main()
