#!/usr/bin/env python3
# ABOUTME: Runs the Ploplet CLI against a local server that answers with
# ABOUTME: hostile bodies, and reports each crash, odd exit code, and hang.
"""Runs the Ploplet CLI against a local server that answers at random.

Usage: python3 fuzz/cli-server.py <seed> <runs>

The server imitates the Ploplet server. With a chance that each run sets,
one answer in that run changes: another status, another JSON, no JSON, or a
broken connection. A run is a finding when its output looks like an uncaught
error, when its exit code is not 0 or 1, when it does not end in time, or
when the server of the harness fails. The exit code is 1 with a finding.
"""
import base64
import hashlib
import http.server
import json
import os
import random
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import uuid

CLI = os.path.join(
    os.path.dirname(os.path.abspath(__file__)), "..", "cli", "ploplet.mjs"
)
HERE = os.path.dirname(os.path.abspath(__file__))
WORK = os.path.join(tempfile.gettempdir(), "ploplet-cli-fuzz-work")
LIMIT = 45
SLUG = re.compile(r"^[a-z]{3,6}(-[a-z]{3,6}){3}$")
FINDING = re.compile(
    r"^undefined$|Cannot read|is not a function|is not iterable|not defined"
    r"|Unexpected token|TypeError|RangeError|URIError|SyntaxError|ReferenceError"
    r"|node:internal|\n\s+at |Maximum call stack|circular|Invalid URL|ERR_"
    r"|out of memory|\[object (Object|Function|Array|Undefined)\]"
    r"|NaN|Infinity|\(node:",
    re.M,
)

world = None


class Raw:
    """A body that is already JSON text."""

    def __init__(self, data):
        self.data = data


def encode(body):
    return body.data if isinstance(body, Raw) else json.dumps(body).encode()


class Server(http.server.ThreadingHTTPServer):
    daemon_threads = True

    def handle_error(self, request, client_address):
        """The CLI can reset or close the connection before the answer is
        complete. That is a part of a hostile run. Any other exception is a
        finding: the harness has a defect, or the CLI sent an odd request."""
        error = sys.exc_info()[1]
        if not isinstance(error, (BrokenPipeError, ConnectionResetError)):
            # The thread can end after the run of the CLI, so the error names
            # its own run.
            world.errors.append(f"in run {world.run}: {type(error).__name__}: {error}")


class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *args):
        pass

    def answer(self, status, body, ctype="application/json", extra=None, raw=None):
        data = raw if raw is not None else encode(body)
        world.note(f"-> {status} {len(data)}B {data[:90]!r}")
        try:
            self.send_response(status)
            if extra:
                for key, value in extra.items():
                    self.send_header(key, value)
            if status not in (204, 304):
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            if data and self.command != "HEAD":
                self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def handle_any(self):
        length = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(length) if length else b""
        world.note(f"<- {self.command} {self.path} {length}B")
        self.server.count += 1
        if self.server.count % 7 == 0:
            # Keep the connection pool small: the CLI makes a new one each run.
            self.close_connection = True
        try:
            world.respond(self, body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    do_GET = do_POST = do_PUT = do_HEAD = do_DELETE = do_OPTIONS = handle_any


class World:
    def __init__(self, port, seed):
        self.port = port
        self.rng = random.Random(seed)
        self.plops = {}
        self.uploaded = {}
        self.lines = []
        self.errors = []
        self.run = 0
        self.bad = 0.0
        self.mode = "random"

    def root(self):
        return f"http://127.0.0.1:{self.port}"

    def note(self, line):
        self.lines.append(line)

    def take(self):
        lines, self.lines = self.lines, []
        return lines

    def make(self):
        """A Plop that exists before the run starts."""
        name = "-".join("".join(self.rng.choice("abcde") for _ in range(3)) for _ in range(4))
        ident = str(uuid.uuid4())
        self.plops[ident] = {
            "id": ident,
            "slug": name,
            "version": self.rng.randint(1, 9),
            "files": [
                {"path": "index.html", "size": 4, "digest": sha(b"<h1>")}
            ],
            "title": "Made",
        }
        return self.plops[ident]

    # ---- the faithful server ----
    def respond(self, handler, body):
        path = handler.path.split("?")[0]
        if self.mode == "pending":
            return self.pending_always(handler, body)
        if self.rng.random() < self.bad:
            return self.mutate(handler, body, path)
        return self.faithful(handler, body, path)

    def faithful(self, handler, body, path):
        root = self.root()
        if path == "/v1/publish":
            req = json.loads(body or b"{}")
            files = req.get("files") or {}
            staged = []
            meta = []
            for name, form in sorted(files.items()):
                if isinstance(form, dict) and "base64" in form:
                    raw = base64.b64decode(form["base64"])
                    meta.append({"path": name, "size": len(raw), "digest": sha(raw)})
                elif isinstance(form, str):
                    raw = form.encode()
                    meta.append({"path": name, "size": len(raw), "digest": sha(raw)})
                else:
                    url = root + "/up/" + sha(name.encode())[:16]
                    if url not in self.uploaded:
                        staged.append({"path": name, "url": url})
                    raw = self.uploaded.get(url)
                    if raw is None:
                        meta.append({"path": name, "size": form["size"],
                                     "digest": form["sha256"]})
                    else:
                        meta.append({"path": name, "size": len(raw),
                                     "digest": sha(raw)})
            if staged:
                return handler.answer(
                    202, {"status": "pending", "uploads": staged}
                )
            ident = req.get("id") if req.get("id") in self.plops else str(uuid.uuid4())
            old = self.plops.get(ident)
            plop = {
                "id": ident,
                "slug": old["slug"] if old else new_slug(self.rng),
                "version": (old or {}).get("version", 0) + 1,
                "files": meta,
                "title": req.get("title") or (old or {}).get("title") or "t",
            }
            self.plops[ident] = plop
            return handler.answer(
                200,
                {
                    "status": "ready",
                    "id": ident,
                    "url": root + "/" + plop["slug"],
                    "verify_url": root + "/" + plop["slug"] + ".json",
                    "version": plop["version"],
                    "expires_at": "2029-01-01T00:00:00Z",
                    "write_token": "plp_w_" + "a" * 40,
                },
            )
        if path.startswith("/up/"):
            self.uploaded[self.root() + path.split("?")[0]] = body
            return handler.answer(200, {"status": "uploaded"})
        if path == "/v1/extend":
            req = json.loads(body or b"{}")
            plop = self.plops.get(req.get("id"))
            if not plop:
                return handler.answer(
                    404, {"code": "not_found", "message": "No such Plop."}
                )
            return handler.answer(
                200,
                {
                    "status": "ready",
                    "id": plop["id"],
                    "url": root + "/" + plop["slug"],
                    "expires_at": "2029-01-02T00:00:00Z",
                    "max_expires_at": "2029-01-05T00:00:00Z",
                },
            )
        if path == "/v1/delete":
            req = json.loads(body or b"{}")
            plop = self.plops.pop(req.get("id"), None)
            if not plop:
                return handler.answer(
                    404, {"code": "not_found", "message": "No such Plop."}
                )
            return handler.answer(
                200,
                {"status": "deleted", "id": plop["id"], "url": root + "/" + plop["slug"]},
            )
        if path.endswith(".json"):
            slug = path[1:-5]
            for plop in self.plops.values():
                if plop["slug"] == slug:
                    return handler.answer(
                        200,
                        {
                            "id": plop["id"],
                            "version": plop["version"],
                            "url": root + "/" + plop["slug"],
                            "title": plop["title"],
                            "expires_at": "2029-01-01T00:00:00Z",
                            "files": plop["files"],
                        },
                    )
        handler.answer(404, {"code": "not_found", "message": "Not here."})

    def pending_always(self, handler, body):
        if handler.path.startswith("/v1/publish"):
            return handler.answer(
                202,
                {
                    "status": "pending",
                    "uploads": [
                        {"path": "docs/big.bin", "url": self.root() + "/up/still"}
                    ],
                },
            )
        handler.answer(200, {"status": "uploaded"})

    # ---- the broken server ----
    def mutate(self, handler, body, path):
        r = self.rng
        ok = self.frozen(handler, body, path)
        choice = r.choices(
            ["value", "flip", "nonjson", "status", "net", "slow", "files"],
            weights=[18, 30, 22, 10, 8, 4, 8],
        )[0]
        status, data = ok
        if choice == "value":
            data = r.choice(
                [
                    {}, [], None, "text", 1, True, False, "", -1, 1.5, 2**53,
                    {"error": "boom"}, {"message": "x", "code": {"a": 1},
                                        "next_action": ["y"]},
                    {"code": "stale", "message": "", "current_version": "7"},
                    {"code": 0, "message": "m"}, {"code": [], "message": "m"},
                    nest(r.randint(1, 90000)),
                    {"a": "x" * r.choice([1000, 100000, 3000000])},
                    {"message": "m" * 200000, "next_action": "n" * 200000},
                    {"message": "\u0000\u001f\u007f\u2028\ud800", "code": "x"},
                ]
            )
        elif choice == "flip" and isinstance(data, dict):
            data = dict(data)
            field = r.choice(
                [
                    "status", "id", "url", "verify_url", "version", "expires_at",
                    "max_expires_at", "write_token", "code", "message", "next_action",
                    "files", "uploads", "title", "current_version",
                ]
            )
            data[field] = r.choice(
                [
                    None, 1, 1e21, 1e308, -1, 0, "", "x", True, [], {}, [1], [None],
                    {"a": 1}, "1", "ready", "READY", "javascript:alert(1)",
                    "http://127.0.0.1:1/x", "https://" + "a" * 70000, "\n",
                    "constructor", "__proto__", "plp_w_" + "b" * 5000,
                    self.root() + "/aaaa-bbbb-cccc-dddd.json",
                ]
            )
        elif choice == "files":
            data = dict(data) if isinstance(data, dict) else {}
            data["files"] = r.choice(
                [
                    None, "x", {}, [[]], [None], ["a"], [1],
                    [{"path": None}], [{"path": "index.html"}],
                    [{"path": "index.html", "size": "4", "digest": 1}],
                    [{"path": "__proto__", "size": 1, "digest": "d"}],
                    [{"path": "constructor", "size": 1, "digest": "d"}],
                    [{"path": "a", "size": 1, "digest": "d"}] * 2,
                    [{"path": f"f{i}", "size": i, "digest": "d"} for i in range(5000)],
                    [{"path": "index.html", "size": 4, "digest": sha(b"<h1>")}],
                ]
            )
            data.setdefault("id", next(iter(self.plops), str(uuid.uuid4())))
            data.setdefault("version", 1)
        if choice == "nonjson":
            raw = r.choice(
                [
                    b"", b"<html>Bad gateway</html>", b'{"a":', b'\xef\xbb\xbf{"a":1}',
                    b"\xff\xfe{\x00a\x00", bytes(range(256)) * 4, b" " * 200000,
                    b'{"a":"' + b"x" * 300000 + b'"}', b"\x00" * 100,
                    b'{"status":"ready","id":"' + b"0" * 70000 + b'"}',
                    b"[]", b"null", b'"s"', b"0", b"{}" * 100, b"\n\n\n{}",
                ]
            )
            return handler.answer(status, None, raw=raw, ctype=r.choice(
                ["application/json", "text/html", "text/plain", "application/octet-stream"]))
        if choice == "status":
            return handler.answer(
                r.choice([201, 202, 203, 204, 205, 226, 300, 301, 302, 303, 304, 307,
                          308, 400, 401, 403, 404, 405, 406, 409, 410, 411, 413, 415,
                          418, 421, 425, 429, 431, 451, 499, 500, 501, 502, 503, 504,
                          505, 511, 520, 599]),
                data,
                extra=r.choice([None, {"Location": self.root() + "/v1/publish"},
                                {"Retry-After": "abc"}, {"Content-Encoding": "gzip"}]),
            )
        if choice == "net":
            how = r.choice(["close", "garbage", "bighdr", "shortlen", "gzip", "reset"])
            self.note(f"   net:{how}")
            try:
                if how == "close":
                    self.close(handler)
                    return
                if how == "reset":
                    import socket as s
                    handler.connection.setsockopt(
                        s.IPPROTO_TCP, s.TCP_NODELAY, 1)
                    handler.connection.shutdown(2)
                    return
                if how == "garbage":
                    handler.wfile.write(b"HTTP/9.9 garbage\r\n\r\n\x00\xff")
                elif how == "bighdr":
                    handler.wfile.write(
                        b"HTTP/1.1 200 OK\r\nX-Big: " + b"a" * 40000 + b"\r\n\r\n")
                elif how == "shortlen":
                    handler.wfile.write(
                        b"HTTP/1.1 200 OK\r\nContent-Length: 5000\r\n"
                        b"Content-Type: application/json\r\n\r\n{}")
                elif how == "gzip":
                    handler.wfile.write(
                        b"HTTP/1.1 200 OK\r\nContent-Encoding: gzip\r\n"
                        b"Content-Length: 20\r\n\r\n" + b"not gzip at all!!")
            except (BrokenPipeError, ConnectionResetError):
                pass
            return
        if choice == "slow":
            time.sleep(r.choice([0.5, 1.5, 3]))
        return handler.answer(status, data)

    def close(self, handler):
        self.close_connection = True
        handler.close_connection = True
        handler.connection.close()

    def frozen(self, handler, body, path):
        """The faithful answer, as (status, body), without sending it."""
        sent = {}

        def fake(status, data, ctype="application/json", extra=None, raw=None):
            if "status" not in sent:
                sent["status"] = status
            sent.setdefault("data", data)
            sent.setdefault("raw", raw)

        original = handler.answer
        handler.answer = fake
        try:
            self.respond_straight(handler, body, path)
        except Exception as error:
            # The CLI sent a request that this server did not expect, or the
            # server has a defect. The run goes on with a damaged answer.
            world.errors.append(f"in run {self.run}: the server could not read the request: {error!r}")
        finally:
            handler.answer = original
        return sent.get("status", 200), sent.get("data", sent.get("raw") or {})

    def respond_straight(self, handler, body, path):
        if handler.path.startswith("/v1/publish"):
            req = json.loads(body or b"{}")
            root = self.root()
            files = req.get("files") or {}
            first = next(iter(files), "index.html")
            if any(isinstance(f, dict) and "sha256" in f for f in files.values()):
                return handler.answer(
                    202,
                    {"status": "pending",
                     "uploads": [{"path": first, "url": root + "/up/" + first}]},
                )
            return handler.answer(
                200,
                {"status": "ready", "id": next(iter(self.plops), str(uuid.uuid4())),
                 "url": root + "/aaaa-bbbb-cccc-dddd", "verify_url": root
                 + "/aaaa-bbbb-cccc-dddd.json", "version": 1,
                 "expires_at": "2029-01-01T00:00:00Z"},
            )
        if path.endswith(".json"):
            return handler.answer(
                200,
                {"id": next(iter(self.plops), str(uuid.uuid4())), "version": 1,
                 "files": [{"path": "index.html", "size": 4, "digest": sha(b"<h1>")}]},
            )
        return handler.answer(200, {"status": "ready", "id": next(
            iter(self.plops), str(uuid.uuid4())), "url": self.root()
            + "/aaaa-bbbb-cccc-dddd", "expires_at": "2029-01-01T00:00:00Z"})


def sha(data):
    return hashlib.sha256(data).hexdigest()


def new_slug(rng):
    return "-".join("".join(rng.choice("abcde") for _ in range(3)) for _ in range(4))


def nest(depth):
    """JSON with `depth` nested arrays, as text. `json.dumps` stops at about
    1000 levels with `RecursionError`. The text has no such limit."""
    return Raw(b'{"x":' + b"[" * depth + b"1" + b"]" * depth + b"}")


def make_tree():
    shutil.rmtree(WORK, ignore_errors=True)
    os.makedirs(WORK + "/site/docs", exist_ok=True)
    with open(WORK + "/site/index.html", "w") as f:
        f.write("<h1>Hi</h1>")
    with open(WORK + "/site/notes.md", "w") as f:
        f.write("# Notes\n")
    with open(WORK + "/site/chart.png", "wb") as f:
        f.write(bytes(range(256)) * 3)
    with open(WORK + "/site/docs/big.bin", "wb") as f:
        f.write(os.urandom(45000))
    return WORK + "/site"


def record(plop, root):
    return {
        "url": root + "/" + plop["slug"],
        "id": plop["id"],
        "write_token": "plp_w_" + "a" * 40,
        "version": plop["version"],
        "expires_at": "2029-01-01T00:00:00Z",
        "verify_url": root + "/" + plop["slug"] + ".json",
        "status": "ready",
        "verified": True,
    }


def main():
    seed = int(sys.argv[1])
    runs = int(sys.argv[2])
    only = sys.argv[3] if len(sys.argv) > 3 else None
    server = Server(("127.0.0.1", 0), Handler)
    server.count = 0
    global world
    world = World(server.server_address[1], seed)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    root = world.root()
    site = make_tree()
    findings = 0
    for run in range(runs):
        rng = random.Random(seed * 100000 + run)
        world.run = run
        world.bad = rng.choice([0.0, 0.3, 0.6, 0.9])
        world.mode = os.environ.get("FUZZ_MODE", "random")
        home = tempfile.mkdtemp(prefix="cli-fuzz-home-")
        plop = world.make()
        with open(os.path.join(home, plop["id"] + ".json"), "w") as f:
            json.dump(record(plop, root), f)
        link = root + "/" + plop["slug"]
        kind = only or rng.choice(
            ["publish", "publish", "update", "update", "extend", "delete", "export",
             "list", "dry", "token", "update", "json"])
        args = {
            "publish": [site],
            "update": [site, "--update", rng.choice([link, plop["slug"], plop["id"]])]
            + rng.choice([[], ["--extend"], ["--json"]]),
            "extend": ["extend", rng.choice([link, plop["slug"], plop["id"], link + ".json"])]
            + rng.choice([[], ["--json"]]),
            "delete": ["delete", link],
            "export": ["export", link, "--json"],
            "list": ["list"] + rng.choice([[], ["--json"]]),
            "dry": [site, "--dry-run", "--update", link] + rng.choice([[], ["--json"]]),
            "token": [site, "--update", link],
            "json": [site, "--json", "--title", "T " * 30, "--retry-key", str(uuid.uuid4())],
        }[kind]
        env = dict(os.environ, PLOPLET_URL=root, PLOPLET_HOME=home)
        if kind == "token":
            env["PLOPLET_WRITE_TOKEN"] = "plp_w_" + "a" * 40
        world.take()
        start = time.time()
        limit = 20 if world.mode == "pending" else LIMIT
        try:
            done = subprocess.run(
                ["node", CLI, *args], env=env, capture_output=True, text=True,
                timeout=limit, errors="replace",
            )
            out, err, code = done.stdout, done.stderr, done.returncode
            took = time.time() - start
            finding = None
            if code not in (0, 1):
                finding = f"exit code {code}"
            hit = FINDING.search(err) or FINDING.search(out)
            if hit:
                finding = f"output looks like an uncaught error: {hit.group(0)!r}"
        except subprocess.TimeoutExpired as error:
            out = (error.stdout or b"").decode("replace")
            err = (error.stderr or b"").decode("replace")
            code, took = "timeout", LIMIT
            finding = f"no end after {LIMIT} s"
        # An exception in a thread of the harness server is a finding too.
        errors, world.errors = world.errors, []
        if errors:
            finding = f"{finding}; " if finding else ""
            finding += f"the server of the harness failed {errors[0]}"
        shutil.rmtree(home, ignore_errors=True)
        if finding:
            findings += 1
            print(f"\nFINDING run {run} ({kind}) bad={world.bad}: {finding}")
            print("   args:", " ".join(a.replace(WORK, "$W") for a in args))
            for line in world.take()[:14]:
                print("   " + line[:200])
            print("   stdout:", out[:400].replace(root, "$R").replace(WORK, "$W"))
            print("   stderr:", err[:600].replace(root, "$R").replace(WORK, "$W"))
        elif os.environ.get("FUZZ_VERBOSE"):
            print(f"--- run {run} ({kind}) bad={world.bad} code={code} took={took:.2f}s")
            for line in world.take()[:14]:
                print("   " + line[:170].replace(root, "$R"))
            print("   stderr:", err[:300].replace(root, "$R").replace(WORK, "$W"))
        else:
            world.take()
        if run % 50 == 49:
            print(f"run {run + 1}/{runs}: {findings} findings", flush=True)
    server.shutdown()
    server.server_close()
    # A thread of the server can fail after the last process of the CLI ends.
    time.sleep(0.2)
    for error in world.errors:
        findings += 1
        print(f"\nFINDING the server of the harness failed {error}")
    shutil.rmtree(WORK, ignore_errors=True)
    print(f"done: {runs} runs, {findings} findings")
    sys.exit(1 if findings else 0)


if __name__ == "__main__":
    main()
