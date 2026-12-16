import { ASK } from "./constants.ts";
import { findLastWildcardMatch, matchesWildcard } from "./matcher.ts";
import {
  analyzeShellCommand,
  type ShellCommandAnalysis,
  type ShellComplexity,
} from "./shell.ts";
import type {
  AllowAlwaysMode,
  AllowAlwaysRule,
  PermissionConfig,
  PermissionRequest,
  PermissionState,
  PolicyResolution,
} from "./types.ts";

const STATE_RANK: Record<PermissionState, number> = {
  allow: 0,
  auto: 1,
  ask: 2,
  deny: 3,
};

function appliesWhenComplex(state: PermissionState): boolean {
  return state === "deny" || state === "ask" || state === "auto";
}

/**
 * Prefers the analysis stored on the request.
 * Falls back for hand-built fixtures.
 */
function bashAnalysisOf(request: PermissionRequest): ShellCommandAnalysis {
  return request.bashAnalysis ?? analyzeShellCommand(request.body);
}

/**
 * The general permission state for bash.
 */
function generalBashToolState(
  config: PermissionConfig
): PermissionState | undefined {
  return Object.hasOwn(config.tools, "bash") ? config.tools.bash : undefined;
}

function bashFallbackResolution(config: PermissionConfig): PolicyResolution {
  const toolState = generalBashToolState(config);
  return {
    state: toolState ?? config.default,
    source: toolState ? "tool" : "default",
  };
}

/**
 * Resolves one bash segment against bash rules.
 * Returns undefined if a non-simple segment fails to match a rule.
 */
function resolveBashSegment(
  config: PermissionConfig,
  segment: string,
  complexity: ShellComplexity
): PolicyResolution | undefined {
  const match = findLastWildcardMatch(config.bash, segment);
  if (!match) {
    return complexity !== "simple" ? undefined : bashFallbackResolution(config);
  }
  if (complexity !== "simple" && !appliesWhenComplex(match.state)) {
    return undefined;
  }
  return {
    state: match.state,
    source: "bash",
    matchedPattern: match.pattern,
  };
}

/**
 * Worst state wins across segment resolutions.
 * When ranks tie, keep the later segment's resolution.
 * Returns undefined when there are no votes.
 */
function combineBashSegmentResolutions(
  resolutions: readonly PolicyResolution[]
): PolicyResolution | undefined {
  if (resolutions.length === 0) {return undefined;}
  let worst = resolutions[0]!;
  for (let index = 1; index < resolutions.length; index++) {
    const next = resolutions[index]!;
    if (STATE_RANK[next.state] >= STATE_RANK[worst.state]) {
      worst = next;
    }
  }
  return worst;
}

/**
 * True when every piped segment has an explicit allow match.
 */
function pipedSegmentsAllAllowed(
  config: PermissionConfig,
  segments: readonly string[]
): boolean {
  if (segments.length === 0) {return false;}
  for (const segment of segments) {
    const match = findLastWildcardMatch(config.bash, segment);
    if (!match || match.state !== "allow") {return false;}
  }
  return true;
}

/**
 * Resolves bash policy, including command splitting.
 */
export function resolveBashPolicy(
  config: PermissionConfig,
  request: PermissionRequest
): PolicyResolution {
  const analysis = bashAnalysisOf(request);
  const votes: PolicyResolution[] = [];
  for (const segment of analysis.segments) {
    const resolution = resolveBashSegment(config, segment, analysis.complexity);
    if (resolution) {votes.push(resolution);}
  }
  const combined = combineBashSegmentResolutions(votes);
  if (combined) {return combined;}

  if (
    analysis.complexity === "piped"
    && pipedSegmentsAllAllowed(config, analysis.segments)
  ) {
    return {
      state: config.settings.piped_allow_fallback ?? ASK,
      source: "piped-fallback",
    };
  }
  return bashFallbackResolution(config);
}

/**
 * Newest matching bash rule for one command segment.
 */
function findBashSegmentSessionApproval(
  rules: readonly AllowAlwaysRule[],
  segment: string
): AllowAlwaysRule | undefined {
  for (let index = rules.length - 1; index >= 0; index--) {
    const rule = rules[index]!;
    if (rule.tool !== "bash") {continue;}
    if (rule.kind === "exact") {
      if (rule.body === segment) {return rule;}
      continue;
    }
    if (matchesWildcard(rule.body, segment)) {return rule;}
  }
  return undefined;
}

/**
 * Session approval for bash, including per-segment matching for simple lists.
 */
export function findBashSessionApproval(
  rules: readonly AllowAlwaysRule[],
  request: PermissionRequest
): AllowAlwaysRule | undefined {
  // check full exact match first
  for (let index = rules.length - 1; index >= 0; index--) {
    const rule = rules[index]!;
    if (rule.tool === "bash" && rule.kind === "exact" && rule.body === request.body) {
      return rule;
    }
  }

  const analysis = bashAnalysisOf(request);
  if (analysis.complexity !== "simple") {return undefined;} // non-simple only has full exact match

  // check segments with wildcard / exact
  let lastMatch: AllowAlwaysRule | undefined;
  for (const segment of analysis.segments) {
    const match = findBashSegmentSessionApproval(rules, segment);
    if (!match) {return undefined;}
    lastMatch = match;
  }
  return lastMatch;
}

/**
 * How "allow always" should persist this request for the session.
 */
export function resolveAllowAlwaysMode(
  request: PermissionRequest,
  policy: PolicyResolution
): AllowAlwaysMode {
  if (request.isExternalDirectory && policy.source === "external") {return "exact";}
  if (request.toolName !== "bash") {return "exact";}

  const analysis = bashAnalysisOf(request);
  if (analysis.complexity !== "simple") {return "exact";}
  if (analysis.segments.length > 1) {return "wildcard-list";}
  if (analysis.segments.length === 1) {return "wildcard";}
  return "exact";
}
