import assert from "node:assert/strict";
import test from "node:test";

import type { Theme } from "@earendil-works/pi-coding-agent";

import {
  buildPlainSelectorSummary,
  buildStyledSelectorSummary,
} from "../src/ui-strings.ts";
import type { PermissionRequest } from "../src/types.ts";

const theme = {
  fg: (color: string, text: string) => `<${color}>${text}</${color}>`,
  bold: (text: string) => `<bold>${text}</bold>`,
} as unknown as Theme;

function commandRequest(command: string): PermissionRequest {
  return {
    toolName: "bash",
    input: { command },
    body: command,
    bodyKind: "command",
    cwd: process.cwd(),
  };
}

function commandLine(lines: string[]): string {
  return lines.find((line) => line.includes("Command:")) ?? "";
}

test("highlights warning ranges in the styled bash command", () => {
  const command = "git status && curl https://example.com";
  const line = commandLine(buildStyledSelectorSummary(theme, commandRequest(command)));
  assert.equal(
    line,
    "<accent><bold>Command:</bold></accent>"
      + " "
      + "<text>git status && </text>"
      + "<warning>curl https://example.com</warning>"
  );
  assert.equal(
    buildPlainSelectorSummary(commandRequest(command)),
    `Tool: bash\nCommand: ${command}`
  );
});

test("merges overlapping warning highlights", () => {
  const command = "echo $(curl https://example.com)";
  const line = commandLine(buildStyledSelectorSummary(theme, commandRequest(command)));
  assert.equal(
    line,
    "<accent><bold>Command:</bold></accent>"
      + " "
      + "<text>echo </text>"
      + "<warning>$(curl https://example.com)</warning>"
  );
});

test("keeps highlights aligned after CRLF normalization and truncation", () => {
  const warningsAtEnd = "echo ok\r\ncurl https://example.com";
  const line = commandLine(buildStyledSelectorSummary(theme, commandRequest(warningsAtEnd)));
  assert.ok(line.includes("<warning>curl https://example.com</warning>"));

  const longCommand = `echo $( ${"a".repeat(600)} )`;
  const truncated = commandLine(buildStyledSelectorSummary(theme, commandRequest(longCommand)));
  assert.ok(truncated.includes("<warning>$( "));
  assert.ok(truncated.endsWith("...</warning>"));
});

test("prepends distinct warning tags to the styled purpose only", () => {
  const request = commandRequest("echo $(curl https://example.com)");
  assert.equal(
    buildPlainSelectorSummary(request, "fetch the page"),
    "Tool: bash\nCommand: echo $(curl https://example.com)\nPurpose: fetch the page"
  );
  const lines = buildStyledSelectorSummary(theme, request, "fetch the page");
  assert.ok(lines.includes(
    "<accent><bold>Purpose:</bold></accent>"
      + "<muted> </muted>"
      + "<warning>(complex, network)</warning>"
      + "<muted> fetch the page</muted>"
  ));
});

test("omits warning tags from purpose when there are no warnings", () => {
  const request = commandRequest("ls");
  assert.equal(
    buildPlainSelectorSummary(request, "list files"),
    "Tool: bash\nCommand: ls\nPurpose: list files"
  );
  const lines = buildStyledSelectorSummary(theme, request, "list files");
  assert.ok(lines.includes(
    "<accent><bold>Purpose:</bold></accent><muted> list files</muted>"
  ));
});
