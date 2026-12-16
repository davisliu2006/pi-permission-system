import assert from "node:assert/strict";
import test from "node:test";

import { mergeConfigs, normalizeConfig } from "../src/config.ts";
import { parseJsonc } from "../src/jsonc.ts";
import {
  parseAiModelRef,
  toPermissionState,
  toRecord,
  type ConfigWarning,
  type PermissionConfig,
} from "../src/types.ts";
import {
  IGNORED_AI_MODEL_WARNING,
  IGNORED_AUTO_ALLOW_CRITERIA_WARNING,
  IGNORED_PIPED_ALLOW_FALLBACK_WARNING,
  IGNORED_IGNORE_GLOBAL_LOCAL_ONLY_WARNING,
  IGNORED_IGNORE_GLOBAL_WARNING,
} from "../src/warning-strings.ts";

test("normalizes permission state strings", () => {
  assert.equal(toPermissionState("allow"), "allow");
  assert.equal(toPermissionState("auto"), "auto");
  assert.equal(toPermissionState("ask"), "ask");
  assert.equal(toPermissionState("deny"), "deny");
  assert.equal(toPermissionState("ALLOW"), undefined);
  assert.equal(toPermissionState(undefined), undefined);
  assert.equal(toPermissionState(null), undefined);
});

test("converts records without accepting arrays or null", () => {
  const input = { path: "a.txt" };
  assert.equal(toRecord(input), input);
  assert.equal(toRecord(null), undefined);
  assert.equal(toRecord(undefined), undefined);
  assert.equal(toRecord([]), undefined);
  assert.equal(toRecord("value"), undefined);
});

test("parses jsonc comments and trailing commas", () => {
  const value = parseJsonc(`{
    // line comment
    "default": "ask",
    "tools": {
      "read": "allow", /* block comment */
    },
    "bash": {
      "echo // not a comment": "allow",
      "echo \\"quoted\\"": "deny",
    },
  }`);
  assert.deepEqual(value, {
    default: "ask",
    tools: { read: "allow" },
    bash: {
      "echo // not a comment": "allow",
      'echo "quoted"': "deny",
    },
  });
});

test("local config overrides global config including deny", () => {
  const globalConfig: PermissionConfig = {
    default: "ask",
    tools: { bash: "deny", read: "allow" },
    bash: {
      "*": "deny",
      "git status*": "deny",
    },
    external_directory: { write: "deny" },
    settings: {},
  };
  const localConfig: PermissionConfig = {
    default: "allow",
    tools: { bash: "allow" },
    bash: {
      "*": "ask",
      "git status*": "allow",
    },
    external_directory: { write: "allow" },
    settings: {},
  };

  const merged = mergeConfigs(globalConfig, localConfig);
  assert.equal(merged.default, "allow");
  assert.equal(merged.tools.bash, "allow");
  assert.equal(merged.tools.read, "allow");
  assert.equal(merged.bash["*"], "ask");
  assert.equal(merged.bash["git status*"], "allow");
  assert.equal(merged.external_directory.write, "allow");
});

test("local bash rules move to the local position", () => {
  const merged = mergeConfigs(
    {
      default: "ask",
      tools: {},
      bash: {
        "*": "ask",
        "git *": "deny",
        "rm -rf *": "deny",
      },
      external_directory: {},
      settings: {},
    },
    {
      default: "ask",
      tools: {},
      bash: {
        "git *": "allow",
      },
      external_directory: {},
      settings: {},
    }
  );

  assert.deepEqual(Object.keys(merged.bash), ["*", "rm -rf *", "git *"]);
  assert.equal(merged.bash["git *"], "allow");
});

test("parseAiModelRef accepts provider/model-id", () => {
  assert.deepEqual(parseAiModelRef("deepseek/deepseek-flash"), {
    provider: "deepseek",
    modelId: "deepseek-flash",
  });
  assert.deepEqual(parseAiModelRef(" custom/org/model "), {
    provider: "custom",
    modelId: "org/model",
  });
  assert.equal(parseAiModelRef("missing-slash"), undefined);
  assert.equal(parseAiModelRef("/no-provider"), undefined);
  assert.equal(parseAiModelRef("provider/"), undefined);
});

test("normalizes and merges settings", () => {
  const warnings: ConfigWarning[] = [];
  const normalized = normalizeConfig(
    {
      default: "ask",
      settings: {
        ai_model: " deepseek/deepseek-flash ",
        auto_allow_criteria: "  read-only commands  ",
        piped_allow_fallback: "auto",
      },
    },
    "test.jsonc",
    warnings,
    false
  );
  assert.equal(normalized.settings.ai_model, "deepseek/deepseek-flash");
  assert.equal(normalized.settings.auto_allow_criteria, "read-only commands");
  assert.equal(normalized.settings.piped_allow_fallback, "auto");
  assert.equal(warnings.length, 0);

  const ignoredWarnings: ConfigWarning[] = [];
  const ignored = normalizeConfig(
    {
      default: "ask",
      settings: {
        ai_model: "not-a-ref",
        auto_allow_criteria: "   ",
        piped_allow_fallback: "sometimes",
      },
    },
    "test.jsonc",
    ignoredWarnings,
    false
  );
  assert.equal(ignored.settings.ai_model, undefined);
  assert.equal(ignored.settings.auto_allow_criteria, undefined);
  assert.equal(ignored.settings.piped_allow_fallback, undefined);
  assert.deepEqual(
    ignoredWarnings.map((warning) => warning.message),
    [
      IGNORED_AI_MODEL_WARNING,
      IGNORED_AUTO_ALLOW_CRITERIA_WARNING,
      IGNORED_PIPED_ALLOW_FALLBACK_WARNING,
    ]
  );

  const merged = mergeConfigs(
    {
      default: "ask",
      tools: {},
      bash: {},
      external_directory: {},
      settings: {
        ai_model: "deepseek/deepseek-flash",
        auto_allow_criteria: "safe reads",
        piped_allow_fallback: "ask",
      },
    },
    {
      default: "ask",
      tools: {},
      bash: {},
      external_directory: {},
      settings: {
        ai_model: "deepseek/deepseek-pro",
        auto_allow_criteria: "reversible edits",
        piped_allow_fallback: "allow",
      },
    }
  );
  assert.equal(merged.settings.ai_model, "deepseek/deepseek-pro");
  assert.equal(merged.settings.auto_allow_criteria, "reversible edits");
  assert.equal(merged.settings.piped_allow_fallback, "allow");

  const keptGlobal = mergeConfigs(
    {
      default: "ask",
      tools: {},
      bash: {},
      external_directory: {},
      settings: {
        ai_model: "deepseek/deepseek-flash",
        auto_allow_criteria: "safe reads",
        piped_allow_fallback: "ask",
      },
    },
    {
      default: "ask",
      tools: {},
      bash: {},
      external_directory: {},
      settings: {},
    }
  );
  assert.equal(keptGlobal.settings.ai_model, "deepseek/deepseek-flash");
  assert.equal(keptGlobal.settings.auto_allow_criteria, "safe reads");
  assert.equal(keptGlobal.settings.piped_allow_fallback, "ask");
});

test("normalizes settings.ignore_global for local config only", () => {
  const warnings: ConfigWarning[] = [];
  const normalized = normalizeConfig(
    {
      default: "ask",
      settings: { ignore_global: true },
    },
    "local.jsonc",
    warnings,
    true
  );
  assert.equal(normalized.settings.ignore_global, true);
  assert.equal(warnings.length, 0);

  const ignoredWarnings: ConfigWarning[] = [];
  const ignored = normalizeConfig(
    {
      default: "ask",
      settings: { ignore_global: "yes" },
    },
    "local.jsonc",
    ignoredWarnings,
    true
  );
  assert.equal(ignored.settings.ignore_global, undefined);
  assert.deepEqual(
    ignoredWarnings.map((warning) => warning.message),
    [IGNORED_IGNORE_GLOBAL_WARNING]
  );

  const globalWarnings: ConfigWarning[] = [];
  const fromGlobal = normalizeConfig(
    {
      default: "ask",
      settings: { ignore_global: true },
    },
    "global.jsonc",
    globalWarnings,
    false
  );
  assert.equal(fromGlobal.settings.ignore_global, undefined);
  assert.deepEqual(
    globalWarnings.map((warning) => warning.message),
    [IGNORED_IGNORE_GLOBAL_LOCAL_ONLY_WARNING]
  );
});

test("local ignore_global skips global permission sections", () => {
  const merged = mergeConfigs(
    {
      default: "allow",
      tools: { read: "allow", bash: "allow" },
      bash: {
        "git status*": "allow",
        "rm -rf *": "deny",
      },
      external_directory: { write: "ask" },
      settings: {
        ai_model: "deepseek/deepseek-flash",
        auto_allow_criteria: "safe reads",
      },
    },
    {
      default: "ask",
      tools: { write: "ask" },
      bash: { "npm test*": "allow" },
      external_directory: {},
      settings: { ignore_global: true },
    }
  );

  assert.equal(merged.default, "ask");
  assert.deepEqual(merged.tools, { write: "ask" });
  assert.deepEqual(merged.bash, { "npm test*": "allow" });
  assert.deepEqual(merged.external_directory, {});
  assert.equal(merged.settings.ai_model, "deepseek/deepseek-flash");
  assert.equal(merged.settings.auto_allow_criteria, "safe reads");
  assert.equal(merged.settings.ignore_global, true);
});
