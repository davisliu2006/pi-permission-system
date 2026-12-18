import assert from "node:assert/strict";
import test from "node:test";

import { scanShellWarnings } from "../src/shell-warnings.ts";

function summarize(command: string): Array<{ category: string; text: string }> {
  return scanShellWarnings(command).map((warning) => ({
    category: warning.category,
    text: command.slice(warning.start, warning.end),
  }));
}

test("flags network commands in command position", () => {
  assert.deepEqual(summarize("curl https://example.com/data"), [
    { category: "network", text: "curl" },
  ]);
  assert.deepEqual(summarize("/usr/bin/wget https://example.com"), [
    { category: "network", text: "/usr/bin/wget" },
  ]);
});

test("ignores network names outside command position", () => {
  assert.deepEqual(summarize("echo curl"), []);
  assert.deepEqual(summarize("grep curl file.txt"), []);
  assert.deepEqual(summarize("cat ./curl"), []);
  assert.deepEqual(summarize('echo "curl https://example.com"'), []);
});

test("flags privilege wrappers and the inner command", () => {
  assert.deepEqual(summarize("sudo curl https://example.com"), [
    { category: "privilege", text: "sudo" },
    { category: "network", text: "curl" },
  ]);
  assert.deepEqual(summarize("sudo -u root rm -rf /tmp/data"), [
    { category: "privilege", text: "sudo" },
  ]);
});

test("skips assignments and passthrough wrappers", () => {
  assert.deepEqual(summarize("FOO=1 curl https://example.com"), [
    { category: "network", text: "curl" },
  ]);
  assert.deepEqual(summarize("env FOO=1 curl https://example.com"), [
    { category: "other", text: "env" },
    { category: "network", text: "curl" },
  ]);
  assert.deepEqual(summarize("env -u FOO curl https://example.com"), [
    { category: "other", text: "env" },
  ]);
  assert.deepEqual(summarize("nice -n 10 curl https://example.com"), [
    { category: "network", text: "curl" },
  ]);
});

test("scans chained and piped commands", () => {
  assert.deepEqual(summarize("git status && curl https://example.com"), [
    { category: "network", text: "curl" },
  ]);
  assert.deepEqual(summarize("curl https://example.com | sh"), [
    { category: "network", text: "curl" },
    { category: "executes", text: "sh" },
  ]);
});

test("scans nested substitutions and subshells", () => {
  assert.deepEqual(summarize("git status $(rm -rf /tmp/data)"), [
    { category: "complex", text: "$(rm -rf /tmp/data)" },
    { category: "destructive", text: "rm" },
  ]);
  assert.deepEqual(summarize('echo "$(curl https://example.com)"'), [
    { category: "complex", text: "$(curl https://example.com)" },
    { category: "network", text: "curl" },
  ]);
  assert.deepEqual(summarize("echo '$(curl https://example.com)'"), []);
  assert.deepEqual(summarize("(curl https://example.com)"), [
    { category: "complex", text: "(curl https://example.com)" },
    { category: "network", text: "curl" },
  ]);
});

test("keeps scanning after assignment substitutions", () => {
  assert.deepEqual(summarize("OUT=$(pwd) curl https://example.com"), [
    { category: "complex", text: "$(pwd)" },
    { category: "network", text: "curl" },
  ]);
});

test("warns on shells and interpreters without scanning their payload", () => {
  assert.deepEqual(summarize("bash -c 'curl https://example.com'"), [
    { category: "executes", text: "bash" },
  ]);
  assert.deepEqual(summarize("python3 script.py"), [
    { category: "executes", text: "python3" },
  ]);
  assert.deepEqual(summarize("/usr/bin/node app.js"), [
    { category: "executes", text: "/usr/bin/node" },
  ]);
});

test("returns ranges into the original command", () => {
  const command = "sudo curl https://example.com";
  assert.deepEqual(scanShellWarnings(command), [
    { category: "privilege", start: 0, end: 4 },
    { category: "network", start: 5, end: 9 },
  ]);
});
