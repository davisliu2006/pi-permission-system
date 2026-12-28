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
      + "<warning>curl</warning>"
      + "<text> https://example.com</text>"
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
  assert.ok(line.includes("<warning>curl</warning>"));

  const longCommand = `echo $( ${"a".repeat(600)} )`;
  const truncated = commandLine(buildStyledSelectorSummary(theme, commandRequest(longCommand)));
  assert.ok(truncated.includes("<warning>$( "));
  assert.ok(truncated.endsWith("...</warning>"));
});
