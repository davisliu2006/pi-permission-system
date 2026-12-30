import type { Theme } from "@earendil-works/pi-coding-agent";
import {
  ALLOW_ALWAYS_EXACT,
  ALLOW_ALWAYS_WILDCARD,
} from "./constants.ts";
import { resolveAllowAlwaysMode } from "./policy-bash.ts";
import { scanShellWarnings } from "./shell-warnings.ts";
import type { ShellWarning } from "./shell-warnings.ts";
import type { PermissionRequest, PolicyResolution } from "./types.ts";

export const STATUS_SUMMARIZING_REQUEST = "Summarizing permission request...";
export const STATUS_CLASSIFYING_REQUEST = "Classifying permission request...";
export const STATUS_GENERATING_WILDCARD = "Generating bash wildcard...";

export const PERMISSION_DIALOG_TITLE = "Permission Required";
export const PERMISSION_DIALOG_QUESTION = "What should the agent be allowed to do?";

export const WILDCARD_EDITOR_TITLE = "Review bash wildcard";
export const WILDCARD_LIST_EDITOR_TITLE = "Review bash wildcards (semicolon-separated)";
export const BROAD_WILDCARD_TITLE = "Very broad wildcard";

type SummaryLine = {
  label?: string;
  value: string;
};

function normalizeCommand(command: string): string {
  return command.replace(/\r\n/g, "\n");
}

function preview(value: string, limit: number): string {
  const normalized = normalizeCommand(value);
  return normalized.length > limit ? `${normalized.slice(0, limit)}...` : normalized;
}

function scanRequestWarnings(request: PermissionRequest): ShellWarning[] {
  if (request.bodyKind !== "command") {return [];}
  return scanShellWarnings(normalizeCommand(request.body));
}

/**
 * Styles a bash command, highlighting shell warning ranges.
 */
function styleCommand(
  theme: Theme,
  displayed: string,
  warnings: readonly ShellWarning[]
): string {
  if (warnings.length === 0) {
    return theme.fg("text", ` ${displayed}`);
  }
  const highlighted = new Array<boolean>(displayed.length).fill(false);
  for (const warning of warnings) {
    const start = Math.max(0, warning.start);
    const end = Math.min(displayed.length, warning.end);
    for (let index = start; index < end; index++) {
      highlighted[index] = true;
    }
  }

  let output = "";
  let start = 0;
  while (start < displayed.length) {
    const warning = highlighted[start]!;
    let end = start + 1;
    while (end < displayed.length && highlighted[end] === warning) {end++;}
    output += theme.fg(warning ? "warning" : "text", displayed.slice(start, end));
    start = end;
  }
  return ` ${output}`;
}

function formatStyledPurposeWithTags(
  theme: Theme,
  purpose: string,
  warnings: readonly ShellWarning[]
): string {
  const categories = [...new Set(warnings.map((warning) => warning.category))];
  if (categories.length === 0) {
    return theme.fg("muted", ` ${purpose}`);
  }
  return theme.fg("muted", " ")
    + theme.fg("warning", `(${categories.join(", ")})`)
    + theme.fg("muted", ` ${purpose}`);
}

function buildSelectorSummaryLines(
  request: PermissionRequest,
  purpose?: string
): SummaryLine[] {
  const lines: SummaryLine[] = [
    { label: "Tool", value: request.toolName },
  ];
  if (request.bodyKind === "command") {
    lines.push({ label: "Command", value: preview(request.body, 600) });
  } else if (request.bodyKind === "path") {
    const path = preview(request.body, 400);
    lines.push({
      label: "Path",
      value: request.isExternalDirectory ? `(external) ${path}` : path,
    });
  } else {
    lines.push({ label: "Input", value: preview(request.body, 600) });
  }
  if (purpose) {
    lines.push({ label: "Purpose", value: purpose });
  }
  return lines;
}

/**
 * Plain summary shown in the non-TUI permission dialog.
 */
export function buildPlainSelectorSummary(
  request: PermissionRequest,
  purpose?: string
): string {
  return buildSelectorSummaryLines(request, purpose)
    .map((line) => (
      line.label ? `${line.label}: ${line.value}` : line.value)
    )
    .join("\n");
}

/**
 * Styled summary lines shown in the TUI permission dialog.
 */
export function buildStyledSelectorSummary(
  theme: Theme,
  request: PermissionRequest,
  purpose?: string
): string[] {
  const warnings = scanRequestWarnings(request);
  return buildSelectorSummaryLines(request, purpose).map((line) => {
    if (!line.label) {
      return theme.fg("muted", line.value);
    }
    if (line.label === "Purpose") {
      return theme.fg("accent", theme.bold(`${line.label}:`))
        + formatStyledPurposeWithTags(theme, line.value, warnings);
    }
    if (line.label === "Command") {
      return theme.fg("accent", theme.bold(`${line.label}:`))
        + styleCommand(theme, line.value, warnings);
    }
    return theme.fg("accent", theme.bold(`${line.label}:`))
      + theme.fg("text", ` ${line.value}`);
  });
}

/**
 * Label for the "allow always" select option.
 */
export function formatAllowAlwaysOption(
  request: PermissionRequest,
  policy: PolicyResolution
): string {
  return resolveAllowAlwaysMode(request, policy) === "exact"
    ? ALLOW_ALWAYS_EXACT
    : ALLOW_ALWAYS_WILDCARD;
}

export function formatBroadWildcardConfirm(pattern: string): string {
  return `This pattern can match many commands:\n\n${pattern}\n\nSave it for this session?`;
}

export function formatBroadWildcardListConfirm(patterns: readonly string[]): string {
  return `These patterns can match many commands:\n\n${patterns.join("\n")}\n\nSave them for this session?`;
}
