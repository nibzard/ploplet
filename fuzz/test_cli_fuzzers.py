#!/usr/bin/env python3
# ABOUTME: Tests the rules of the two CLI fuzzers for a finding and for a
# ABOUTME: clean end, on paths that a random run reaches rarely.
"""Tests the rules of `fuzz/cli-server.py` and `fuzz/cli-local.py`.

Usage: python3 fuzz/test_cli_fuzzers.py

A random run of a fuzzer reaches some paths rarely: a deep JSON answer, a
failure of the server of the harness, and a finding itself. Each test forces
one path. Do not run this file with a fuzzer at the same time: they use the
same temporary folder.
"""
import contextlib
import importlib.util
import io
import os
import re
import shutil
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
# The test must not leave a `__pycache__` folder in the repository.
sys.dont_write_bytecode = True


def load(name):
    """A fuzzer as a module, from its file."""
    spec = importlib.util.spec_from_file_location(name, os.path.join(HERE, name + ".py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def run_main(module, argv):
    """Runs `main()` of a fuzzer. Returns its output and its exit code."""
    out = io.StringIO()
    code = 0
    sys.argv = argv
    try:
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
            module.main()
    except SystemExit as stop:
        code = stop.code
    return out.getvalue(), code


class ServerFuzzer(unittest.TestCase):
    """`cli-server.py`: the CLI against a hostile server."""

    def setUp(self):
        self.m = load("cli-server")

    def test_deep_answer_is_text(self):
        self.assertEqual(
            self.m.encode(self.m.nest(90000)),
            b'{"x":' + b"[" * 90000 + b"1" + b"]" * 90000 + b"}",
        )
        self.assertEqual(self.m.encode({"a": 1}), b'{"a": 1}')

    def test_server_failure_is_a_finding(self):
        original = self.m.World.respond
        calls = []

        def broken(world, handler, body):
            calls.append(1)
            if len(calls) == 1:
                raise ValueError("boom")
            return original(world, handler, body)

        self.m.World.respond = broken
        text, code = run_main(self.m, ["cli-server.py", "5", "2"])
        self.assertNotIn("Traceback", text)
        self.assertIn("FINDING run 0 (", text)
        self.assertIn("the server of the harness failed in run 0: ValueError: boom", text)
        self.assertTrue(text.rstrip().endswith("done: 2 runs, 1 findings"), text[-300:])
        self.assertEqual(code, 1)

    def test_unreadable_request_is_a_finding(self):
        def odd(world, handler, body, path):
            raise KeyError("size")

        self.m.World.respond_straight = odd
        # Each request takes the path with the damage, so that `frozen()` runs.
        self.m.World.respond = lambda world, handler, body: world.mutate(
            handler, body, handler.path.split("?")[0])
        text, code = run_main(self.m, ["cli-server.py", "5", "1"])
        self.assertNotIn("Traceback", text)
        self.assertIn("the server could not read the request: KeyError('size')", text)
        self.assertTrue(text.rstrip().endswith("done: 1 runs, 1 findings"), text[-300:])
        self.assertEqual(code, 1)

    def test_run_without_finding_exits_with_zero(self):
        text, code = run_main(self.m, ["cli-server.py", "5", "2"])
        self.assertNotIn("Traceback", text)
        self.assertNotIn("FINDING", text)
        self.assertTrue(text.rstrip().endswith("done: 2 runs, 0 findings"), text[-300:])
        self.assertEqual(code, 0)


class LocalFuzzer(unittest.TestCase):
    """`cli-local.py`: the CLI on odd files, folders and argument lists."""

    def setUp(self):
        self.m = load("cli-local")

    def tearDown(self):
        shutil.rmtree(self.m.base, ignore_errors=True)

    def test_run_names_a_finding(self):
        self.m.FINDING = re.compile(r"Dry run")
        tree = self.m.build(files={"index.html": "hi"})
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.m.run("odd tree", [tree, "--dry-run"])
        self.assertEqual(self.m.findings, ["odd tree"])
        self.assertIn(
            "\nFINDING odd tree: output looks like an uncaught error: 'Dry run'",
            out.getvalue(),
        )

    def test_main_exits_with_one_on_a_finding(self):
        self.m.run = lambda *args, **kwargs: (0, "", "")
        self.m.findings.append("dry symlink loop")
        text, code = run_main(self.m, ["cli-local.py", "5", "0"])
        self.assertIn("  - dry symlink loop", text)
        self.assertEqual(code, 1)

    def test_main_removes_its_temporary_folder(self):
        self.m.run = lambda *args, **kwargs: (0, "", "")
        base = self.m.base
        run_main(self.m, ["cli-local.py", "5", "0"])
        self.assertFalse(os.path.exists(base), "files of the fuzzer stay in " + base)


if __name__ == "__main__":
    unittest.main()
