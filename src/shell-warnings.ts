/**
 * Heuristic shell warnings for the permission prompt.
 * Each warning has a category and an index range in the command string.
 * Warnings target common high-impact cases only and are NOT EXHAUSTIVE.
 */

export type ShellWarningCategory =
  | "network"
  | "privilege"
  | "destructive"
  | "executes"
  | "wrapper"
  | "complex";

export type ShellWarning = {
  category: ShellWarningCategory;
  start: number;
  end: number;
};

type Word = {
  start: number;
  end: number;
  text: string;
};

const NETWORK_COMMANDS = new Set([
  "curl",
  "rsync",
  "scp",
  "sftp",
  "wget",
]);

const PRIVILEGE_COMMANDS = new Set([
  "sudo",
]);

const DESTRUCTIVE_COMMANDS = new Set([
  "dd",
  "rm",
  "rmdir",
]);

const EXECUTES_COMMANDS = new Set([
  "bash",
  "bun",
  "dash",
  "deno",
  "fish",
  "lua",
  "node",
  "nodejs",
  "perl",
  "php",
  "powershell",
  "pwsh",
  "python",
  "python2",
  "python3",
  "ruby",
  "sh",
  "ts-node",
  "zsh",
]);

const PASSTHROUGH_WRAPPERS = new Set([
  "command",
  "env",
  "nice",
  "nohup",
  "setsid",
  "stdbuf",
  "time",
  "timeout",
  "xargs",
]);

const COMMAND_CATEGORY_SETS: Array<
  [ReadonlySet<string>, ShellWarningCategory]
> = [
  [EXECUTES_COMMANDS, "executes"],
  [NETWORK_COMMANDS, "network"],
  [DESTRUCTIVE_COMMANDS, "destructive"],
];

/**
 * Scans a shell command for warning categories and source ranges.
 */
export function scanShellWarnings(command: string): ShellWarning[] {
  const warnings: ShellWarning[] = [];
  scanRange(command, 0, warnings);
  return dedupeWarnings(warnings);
}

/**
 * Recursively scans a subcommand with an index offset.
 */
function scanRange(
  command: string,
  offset: number,
  warnings: ShellWarning[]
): void {
  let index = 0;
  let expectCommand = true;
  let afterAssignment = false;
  let pendingCommand: {
    category: ShellWarningCategory;
    start: number;
    end: number;
  } | undefined;

  const trackCommandEnd = (end: number): void => {
    if (pendingCommand) {pendingCommand.end = offset + end;}
  };

  const flushCommand = (): void => {
    if (!pendingCommand) {return;}
    warnings.push({
      category: pendingCommand.category,
      start: pendingCommand.start,
      end: pendingCommand.end,
    });
    pendingCommand = undefined;
  };

  const finishConstruct = (end: number): void => {
    trackCommandEnd(end);
    if (!afterAssignment) {expectCommand = false;}
    afterAssignment = false;
  };

  while (index < command.length) {
    const c = command[index]!;

    // skip whitespace
    if (isWhitespace(c)) {
      index++;
      continue;
    }

    // comment
    if (c === "#" && expectCommand) {
      index = skipComment(command, index);
      continue;
    }

    // arithmetic
    if (command.startsWith("$((", index)) {
      const close = findArithmeticClose(command, index+3);
      const end = close === -1 ? command.length : close;
      scanSubstitutionsIn(command, index, end, offset, warnings);
      index = end;
      finishConstruct(index);
      continue;
    }

    // command substitution ($())
    if (command.startsWith("$(", index)) {
      index = scanGroup(command, index, index+2, offset, warnings);
      finishConstruct(index);
      continue;
    }

    // command substitution (backticks)
    if (c === "`") {
      index = scanBackticks(command, index, offset, warnings);
      finishConstruct(index);
      continue;
    }

    // process substitution (<() or >())
    if (
      (c === "<" || c === ">")
      && command[index+1] === "("
    ) {
      index = scanGroup(command, index, index+2, offset, warnings);
      finishConstruct(index);
      continue;
    }

    // subshell group
    if (c === "(") {
      const dollarPrefix = index > 0 && command[index-1] === "$";
      const constructStart = dollarPrefix ? index-1 : index;
      index = scanGroup(command, constructStart, index+1, offset, warnings);
      finishConstruct(index);
      continue;
    }

    // closing paren
    if (c === ")") {
      flushCommand();
      index++;
      expectCommand = false;
      continue;
    }

    // & or &&
    if (c === "&") {
      flushCommand();
      if (command[index+1] === "&") { // &&
        index += 2;
      } else { // background process
        warnings.push({
          category: "complex",
          start: offset + index,
          end: offset + index + 1,
        });
        index++;
      }
      expectCommand = true;
      afterAssignment = false;
      continue;
    }

    // | or ||
    if (c === "|") {
      flushCommand();
      index += command[index+1] === "|" || command[index+1] === "&" ? 2 : 1;
      expectCommand = true;
      afterAssignment = false;
      continue;
    }

    // seperator
    if (c === ";" || c === "\n" || c === "\r") {
      flushCommand();
      index++;
      expectCommand = true;
      afterAssignment = false;
      continue;
    }

    if (expectCommand) {
      const word = readWord(command, index);
      if (!word) {
        index++;
        continue;
      }

      // VAR=value (env)
      if (isAssignment(word.text)) {
        index = word.end;
        afterAssignment = true;
        continue;
      }

      const name = commandBasename(word.text);
      afterAssignment = false;
      // privilege command
      if (PRIVILEGE_COMMANDS.has(name)) {
        pendingCommand = {
          category: "privilege",
          start: offset + word.start,
          end: offset + word.end,
        };
        index = word.end;
        expectCommand = false;
        continue;
      }

      // passthrough wrapper
      if (PASSTHROUGH_WRAPPERS.has(name)) {
        pendingCommand = {
          category: "wrapper",
          start: offset + word.start,
          end: offset + word.end,
        };
        index = word.end;
        expectCommand = false;
        continue;
      }

      // generic command check
      const category = commandWarningCategory(name);
      if (category) {
        pendingCommand = {
          category,
          start: offset + word.start,
          end: offset + word.end,
        };
      }
      index = word.end;
      expectCommand = false;
      continue;
    }

    // scan for substitutions in arguments
    if (c === "'" || c === '"') {
      const quoted = readQuoted(command, index);
      trackCommandEnd(quoted.end);
      if (!quoted.closed) {
        warnings.push({
          category: "complex",
          start: offset + index,
          end: offset + command.length,
        });
        scanSubstitutionsIn(command, quoted.contentStart, command.length, offset, warnings);
        flushCommand();
        return;
      }
      if (c === '"') {
        scanSubstitutionsIn(
          command,
          quoted.contentStart,
          quoted.contentEnd,
          offset,
          warnings
        );
      }
      index = quoted.end;
      continue;
    }

    const word = readWord(command, index);
    if (word) {
      trackCommandEnd(word.end);
      scanSubstitutionsIn(command, word.start, word.end, offset, warnings);
      index = word.end;
      continue;
    }

    index++;
  }

  flushCommand();
}

/**
 * Flags a parenthesized or backtick group as complex and scans its contents.
 */
function scanNestedConstruct(
  command: string,
  constructStart: number,
  innerStart: number,
  close: number,
  offset: number,
  warnings: ShellWarning[]
): number {
  const innerEnd = close === -1 ? command.length : close;
  const constructEnd = close === -1 ? command.length : close+1;
  warnings.push({
    category: "complex",
    start: offset + constructStart,
    end: offset + constructEnd,
  });
  scanRange(command.slice(innerStart, innerEnd), offset + innerStart, warnings);
  return constructEnd;
}

/**
 * Flags a parenthesized group as complex and scans its inner commands.
 */
function scanGroup(
  command: string,
  constructStart: number,
  innerStart: number,
  offset: number,
  warnings: ShellWarning[]
): number {
  return scanNestedConstruct(
    command,
    constructStart,
    innerStart,
    findMatchingParen(command, innerStart-1),
    offset,
    warnings
  );
}

/**
 * Scans a backtick group.
 */
function scanBackticks(
  command: string,
  start: number,
  offset: number,
  warnings: ShellWarning[]
): number {
  return scanNestedConstruct(
    command,
    start,
    start+1,
    findClosingBacktick(command, start+1),
    offset,
    warnings
  );
}

/**
 * Returns the network, destructive, or executes category for a command name.
 */
function commandWarningCategory(name: string): ShellWarningCategory | undefined {
  return COMMAND_CATEGORY_SETS.find(([names]) => names.has(name))?.[1];
}

/**
 * Scans a range of argument text for substitutions and backticks.
 */
function scanSubstitutionsIn(
  command: string,
  start: number,
  end: number,
  offset: number,
  warnings: ShellWarning[]
): void {
  let index = start;
  while (index < end) {
    const character = command[index]!;
    if (character === "\\") {
      index += 2;
      continue;
    }
    if (character === "'") {
      const quoted = readQuoted(command, index);
      index = quoted.closed ? quoted.end : end;
      continue;
    }
    if (command.startsWith("$((", index) && index+3 <= end) {
      const close = findArithmeticClose(command, index+3);
      index = close === -1 || close > end ? end : close;
      continue;
    }
    if (command.startsWith("$(", index) && index+2 <= end) {
      const next = scanGroup(command, index, index+2, offset, warnings);
      index = next;
      continue;
    }
    if (character === "`") {
      index = scanBackticks(command, index, offset, warnings);
      continue;
    }
    index++;
  }
}

/**
 * Reads the next word.
 * Handles cases where quotes are used to wrap command names.
 */
function readWord(command: string, start: number): Word | undefined {
  if (start >= command.length) {return undefined;}
  const first = command[start]!;
  if (isWordBoundary(first)) {return undefined;}

  let index = start;
  let text = "";
  while (index < command.length) {
    const character = command[index]!;
    if (isWordBoundary(character)) {break;}
    if (character === "\\") {
      text += command[index+1] ?? "";
      index += 2;
      continue;
    }
    if (character === "'" || character === '"') {
      const quoted = readQuoted(command, index);
      text += command.slice(quoted.contentStart, quoted.contentEnd);
      index = quoted.end;
      if (!quoted.closed) {break;}
      continue;
    }
    text += character;
    index++;
  }
  if (index === start) {return undefined;}
  return { start, end: index, text };
}

/**
 * Reads a quoted string starting at index.
 */
function readQuoted(
  command: string,
  start: number
): {
  end: number;
  closed: boolean;
  contentStart: number;
  contentEnd: number;
} {
  const quote = command[start]!;
  let index = start+1;
  while (index < command.length) {
    const character = command[index]!;
    if (quote === '"' && character === "\\") {
      index += 2;
      continue;
    }
    if (character === quote) {
      return {
        end: index+1,
        closed: true,
        contentStart: start+1,
        contentEnd: index,
      };
    }
    index++;
  }
  return {
    end: command.length,
    closed: false,
    contentStart: start+1,
    contentEnd: command.length,
  };
}

/**
 * Returns the index of the closing parenthesis.
 */
function findMatchingParen(command: string, openIndex: number): number {
  let depth = 0;
  let index = openIndex;
  while (index < command.length) {
    const character = command[index]!;
    if (character === "\\") {
      index += 2;
      continue;
    }
    if (character === "'" || character === '"') {
      const quoted = readQuoted(command, index);
      if (!quoted.closed) {return -1;}
      index = quoted.end;
      continue;
    }
    if (character === "(") {depth++;}
    if (character === ")") {
      depth--;
      if (depth === 0) {return index;}
    }
    index++;
  }
  return -1;
}

/**
 * Returns the index of the next unescaped backtick, or -1.
 */
function findClosingBacktick(command: string, start: number): number {
  let index = start;
  while (index < command.length) {
    if (command[index] === "\\") {
      index += 2;
      continue;
    }
    if (command[index] === "`") {return index;}
    index++;
  }
  return -1;
}

/**
 * Returns the index after the `))` closing an arithmetic expansion.
 */
function findArithmeticClose(command: string, start: number): number {
  const close = command.indexOf("))", start);
  return close === -1 ? -1 : close + 2;
}

/**
 * Returns the index after skipping a comment (#...).
 */
function skipComment(command: string, index: number): number {
  const newline = command.indexOf("\n", index);
  return newline === -1 ? command.length : newline;
}

/**
 * Returns whether text looks like a `VAR=value` assignment.
 */
function isAssignment(text: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*=/.test(text);
}

/**
 * Returns a command name with any directory prefix stripped.
 */
function commandBasename(text: string): string {
  return text.slice(text.lastIndexOf("/") + 1);
}

/**
 * Returns whether a character is horizontal whitespace.
 */
function isWhitespace(character: string): boolean {
  return character === " " || character === "\t";
}

/**
 * Returns whether a character ends a shell word.
 */
function isWordBoundary(character: string): boolean {
  return isWhitespace(character)
    || character === "\n"
    || character === "\r"
    || character === ";"
    || character === "&"
    || character === "|"
    || character === "("
    || character === ")"
    || character === "<"
    || character === ">"
    || character === "`";
}

/**
 * Removes duplicate warnings and sorts them by position.
 */
function dedupeWarnings(warnings: ShellWarning[]): ShellWarning[] {
  const unique = new Map<string, ShellWarning>();
  for (const warning of warnings) {
    const key = `${warning.category}:${warning.start}:${warning.end}`;
    if (!unique.has(key)) {unique.set(key, warning);}
  }
  return [...unique.values()].sort((left, right) => (
    left.start - right.start
    || left.end - right.end
    || left.category.localeCompare(right.category)
  ));
}
