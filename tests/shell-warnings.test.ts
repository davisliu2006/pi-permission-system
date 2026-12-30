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
    { category: "network", text: "curl https://example.com/data" },
  ]);
  assert.deepEqual(summarize("/usr/bin/wget https://example.com"), [
    { category: "network", text: "/usr/bin/wget https://example.com" },
  ]);
});

test("ignores network names outside command position", () => {
  assert.deepEqual(summarize("echo curl"), []);
  assert.deepEqual(summarize("grep curl file.txt"), []);
  assert.deepEqual(summarize("cat ./curl"), []);
  assert.deepEqual(summarize('echo "curl https://example.com"'), []);
});

test("flags privilege wrappers across the wrapped section", () => {
  assert.deepEqual(summarize("sudo curl https://example.com"), [
    { category: "privilege", text: "sudo curl https://example.com" },
  ]);
  assert.deepEqual(summarize("sudo -u root rm -rf /tmp/data"), [
    { category: "privilege", text: "sudo -u root rm -rf /tmp/data" },
  ]);
});

test("skips assignments and warns on passthrough wrappers", () => {
  assert.deepEqual(summarize("FOO=1 curl https://example.com"), [
    { category: "network", text: "curl https://example.com" },
  ]);
  assert.deepEqual(summarize("env FOO=1 curl https://example.com"), [
    { category: "wrapper", text: "env FOO=1 curl https://example.com" },
  ]);
  assert.deepEqual(summarize("env -u FOO curl https://example.com"), [
    { category: "wrapper", text: "env -u FOO curl https://example.com" },
  ]);
  assert.deepEqual(summarize("nice -n 10 curl https://example.com"), [
    { category: "wrapper", text: "nice -n 10 curl https://example.com" },
  ]);
});

test("warns on passthrough wrappers without parsing their arguments", () => {
  assert.deepEqual(summarize("timeout 30 curl https://example.com"), [
    { category: "wrapper", text: "timeout 30 curl https://example.com" },
  ]);
  assert.deepEqual(summarize("timeout -k 5 10s npm test"), [
    { category: "wrapper", text: "timeout -k 5 10s npm test" },
  ]);
  assert.deepEqual(summarize("stdbuf -oL node app.js"), [
    { category: "wrapper", text: "stdbuf -oL node app.js" },
  ]);
  assert.deepEqual(summarize("setsid -f rm -rf /tmp/data"), [
    { category: "wrapper", text: "setsid -f rm -rf /tmp/data" },
  ]);
  assert.deepEqual(summarize("xargs -I {} rm -rf {}"), [
    { category: "wrapper", text: "xargs -I {} rm -rf {}" },
  ]);
  assert.deepEqual(summarize("command -v curl"), [
    { category: "wrapper", text: "command -v curl" },
  ]);
  assert.deepEqual(summarize("sudo ls; curl https://example.com"), [
    { category: "privilege", text: "sudo ls" },
    { category: "network", text: "curl https://example.com" },
  ]);
  assert.deepEqual(summarize("sudo apt update && echo done"), [
    { category: "privilege", text: "sudo apt update" },
  ]);
  assert.deepEqual(summarize("timeout 30 curl https://example.com | tee out"), [
    { category: "wrapper", text: "timeout 30 curl https://example.com" },
  ]);
});

test("scans chained and piped commands", () => {
  assert.deepEqual(summarize("git status && curl https://example.com"), [
    { category: "network", text: "curl https://example.com" },
  ]);
  assert.deepEqual(summarize("curl https://example.com | sh"), [
    { category: "network", text: "curl https://example.com" },
    { category: "executes", text: "sh" },
  ]);
});

test("scans nested substitutions and subshells", () => {
  assert.deepEqual(summarize("git status $(rm -rf /tmp/data)"), [
    { category: "complex", text: "$(rm -rf /tmp/data)" },
    { category: "destructive", text: "rm -rf /tmp/data" },
  ]);
  assert.deepEqual(summarize('echo "$(curl https://example.com)"'), [
    { category: "complex", text: "$(curl https://example.com)" },
    { category: "network", text: "curl https://example.com" },
  ]);
  assert.deepEqual(summarize("echo '$(curl https://example.com)'"), []);
  assert.deepEqual(summarize("(curl https://example.com)"), [
    { category: "complex", text: "(curl https://example.com)" },
    { category: "network", text: "curl https://example.com" },
  ]);
});

test("keeps scanning after assignment substitutions", () => {
  assert.deepEqual(summarize("OUT=$(pwd) curl https://example.com"), [
    { category: "complex", text: "$(pwd)" },
    { category: "network", text: "curl https://example.com" },
  ]);
});

test("warns on shells and interpreters without scanning their payload", () => {
  assert.deepEqual(summarize("bash -c 'curl https://example.com'"), [
    { category: "executes", text: "bash -c 'curl https://example.com'" },
  ]);
  assert.deepEqual(summarize("python3 script.py"), [
    { category: "executes", text: "python3 script.py" },
  ]);
  assert.deepEqual(summarize("/usr/bin/node app.js"), [
    { category: "executes", text: "/usr/bin/node app.js" },
  ]);
});

test("returns ranges into the original command", () => {
  const command = "git status && curl https://example.com";
  assert.deepEqual(scanShellWarnings(command), [
    { category: "network", start: 14, end: command.length },
  ]);
});
