import assert from "node:assert/strict";
import test from "node:test";

import { analyzeShellCommand } from "../src/shell.ts";

test("detects piped shell syntax", () => {
  for (const command of [
    "git status | sh",
    "git status |& sh",
  ]) {
    assert.equal(analyzeShellCommand(command).complexity, "piped", command);
  }
});

test("detects complex shell syntax", () => {
  for (const command of [
    "git status &",
    "(git status)",
    "git status $(rm -rf /)",
    "git status `rm -rf /`",
    "git status <(rm -rf /)",
  ]) {
    assert.equal(analyzeShellCommand(command).complexity, "complex", command);
  }
});

test("pipes split into segments while staying piped", () => {
  assert.deepEqual(analyzeShellCommand("git status | sh"), {
    complexity: "piped",
    segments: ["git status", "sh"],
  });
  assert.deepEqual(analyzeShellCommand("git status |& sh"), {
    complexity: "piped",
    segments: ["git status", "sh"],
  });
  assert.deepEqual(analyzeShellCommand("a | b | c"), {
    complexity: "piped",
    segments: ["a", "b", "c"],
  });
  assert.deepEqual(analyzeShellCommand("git status && git log | sh"), {
    complexity: "piped",
    segments: ["git status", "git log", "sh"],
  });
  assert.deepEqual(analyzeShellCommand("echo 'a | b' | cat"), {
    complexity: "piped",
    segments: ["echo 'a | b'", "cat"],
  });
});

test("simple commands and list sequences are simple", () => {
  for (const command of [
    "git status",
    "git status --short",
    "echo 'a; b'",
    'echo "a && b"',
    "echo a\\;b",
    "echo a\\&\\&b",
    "echo '$(rm -rf /)'",
    "git status; git log",
    "git status && git log",
    "git status || git log",
    "git status\ngit log",
    "git status\r\ngit log",
  ]) {
    assert.equal(analyzeShellCommand(command).complexity, "simple", command);
  }
});

test("splits simple sequences on list separators and newlines", () => {
  assert.deepEqual(analyzeShellCommand("git status; git log"), {
    complexity: "simple",
    segments: ["git status", "git log"],
  });
  assert.deepEqual(analyzeShellCommand("git status;"), {
    complexity: "simple",
    segments: ["git status"],
  });
  assert.deepEqual(analyzeShellCommand("git status;; git log"), {
    complexity: "simple",
    segments: ["git status", "git log"],
  });
  assert.deepEqual(analyzeShellCommand("git status && git log"), {
    complexity: "simple",
    segments: ["git status", "git log"],
  });
  assert.deepEqual(analyzeShellCommand("git status || git log"), {
    complexity: "simple",
    segments: ["git status", "git log"],
  });
  assert.deepEqual(analyzeShellCommand("git status && git log || git show"), {
    complexity: "simple",
    segments: ["git status", "git log", "git show"],
  });
  assert.deepEqual(analyzeShellCommand("git status\ngit log"), {
    complexity: "simple",
    segments: ["git status", "git log"],
  });
  assert.deepEqual(analyzeShellCommand("git status\r\ngit log"), {
    complexity: "simple",
    segments: ["git status", "git log"],
  });
  assert.deepEqual(analyzeShellCommand("echo 'a; b'; git status"), {
    complexity: "simple",
    segments: ["echo 'a; b'", "git status"],
  });
});

test("command substitution inside double quotes is complex", () => {
  assert.equal(analyzeShellCommand('echo "$(rm -rf /)"').complexity, "complex");
  assert.equal(analyzeShellCommand('echo "`rm -rf /`"').complexity, "complex");
});

test("unterminated quotes are treated as complex", () => {
  assert.equal(analyzeShellCommand("echo 'unterminated").complexity, "complex");
  assert.equal(analyzeShellCommand('echo "unterminated').complexity, "complex");
});
