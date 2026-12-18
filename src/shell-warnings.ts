/**
 * Heuristic shell warnings for the permission prompt.
 * Each warning has a category and an index range in the command string.
 */

export type ShellWarningCategory =
  | "network"
  | "privilege"
  | "destructive"
  | "executes"
  | "other"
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
  "aria2c",
  "curl",
  "ftp",
  "http",
  "https",
  "httpie",
  "lftp",
  "nc",
  "ncat",
  "netcat",
  "rsync",
  "scp",
  "sftp",
  "socat",
  "ssh",
  "wget",
]);

const PRIVILEGE_COMMANDS = new Set([
  "doas",
  "pkexec",
  "su",
  "sudo",
]);

const DESTRUCTIVE_COMMANDS = new Set([
  "dd",
  "rm",
  "rmdir",
  "shred",
  "unlink",
]);

const OTHER_COMMANDS = new Set([
  "env",
]);

const EXECUTES_COMMANDS = new Set([
  "ash",
  "bash",
  "bun",
  "csh",
  "dash",
  "deno",
  "fish",
  "ksh",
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
  "tcsh",
  "zsh",
]);

const PASSTHROUGH_WRAPPERS = new Set([
  "builtin",
  "command",
  "env",
  "exec",
  "nice",
  "nohup",
  "time",
  "watch",
  "xargs",
]);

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
    if (startsWith(command, index, "$((")) {
      const close = findArithmeticClose(command, index+3);
      const end = close === -1 ? command.length : close;
      scanSubstitutionsIn(command, index, end, offset, warnings);
      index = end;
      if (!afterAssignment) {expectCommand = false;}
      afterAssignment = false;
      continue;
    }

    // command substitution ($())
    if (startsWith(command, index, "$(")) {
      index = scanGroup(command, index, index+2, offset, warnings);
      if (!afterAssignment) {expectCommand = false;}
      afterAssignment = false;
      continue;
    }

    // command substitution (backticks)
    if (c === "`") {
      index = scanBackticks(command, index, offset, warnings);
      if (!afterAssignment) {expectCommand = false;}
      afterAssignment = false;
      continue;
    }

    // process substitution (<() or >())
    if (
      (c === "<" || c === ">")
      && command[index+1] === "("
    ) {
      index = scanGroup(command, index, index+2, offset, warnings);
      if (!afterAssignment) {expectCommand = false;}
      afterAssignment = false;
      continue;
    }

    // subshell group
    if (c === "(") {
      const dollarPrefix = index > 0 && command[index-1] === "$";
      const constructStart = dollarPrefix ? index-1 : index;
      index = scanGroup(command, constructStart, index+1, offset, warnings);
      if (!afterAssignment) {expectCommand = false;}
      afterAssignment = false;
      continue;
    }

    // closing paren
    if (c === ")") {
      index++;
      expectCommand = false;
      continue;
    }

    // & or &&
    if (c === "&") {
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
      index += command[index+1] === "|" || command[index+1] === "&" ? 2 : 1;
      expectCommand = true;
      afterAssignment = false;
      continue;
    }

    // seperator
    if (c === ";" || c === "\n" || c === "\r") {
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
      if (PRIVILEGE_COMMANDS.has(name)) {
        warnings.push({
          category: "privilege",
          start: offset + word.start,
          end: offset + word.end,
        });
        index = skipWrapperArgs(command, word.end, name);
        continue;
      }

      if (PASSTHROUGH_WRAPPERS.has(name)) {
        emitCommandWarning(name, offset + word.start, offset + word.end, warnings);
        index = skipWrapperArgs(command, word.end, name);
        continue;
      }

      emitCommandWarning(name, offset + word.start, offset + word.end, warnings);
      index = word.end;
      expectCommand = false;
      continue;
    }

    // argument / redirection text
    if (c === "'" || c === '"') {
      const quoted = readQuoted(command, index);
      if (!quoted.closed) {
        warnings.push({
          category: "complex",
          start: offset + index,
          end: offset + command.length,
        });
        scanSubstitutionsIn(command, quoted.contentStart, command.length, offset, warnings);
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
      scanSubstitutionsIn(command, word.start, word.end, offset, warnings);
      index = word.end;
      continue;
    }

    index++;
  }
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
  const close = findMatchingParen(command, innerStart-1);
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
 * Scans a backtick group
 */
function scanBackticks(
  command: string,
  start: number,
  offset: number,
  warnings: ShellWarning[]
): number {
  const close = findClosingBacktick(command, start+1);
  const innerEnd = close === -1 ? command.length : close;
  const constructEnd = close === -1 ? command.length : close+1;
  warnings.push({
    category: "complex",
    start: offset + start,
    end: offset + constructEnd,
  });
  scanRange(command.slice(start+1, innerEnd), offset + start + 1, warnings);
  return constructEnd;
}

/**
 * Skips a wrapper's assignments and flags, landing on the wrapped command.
 */
function skipWrapperArgs(command: string, index: number, wrapper: string): number {
  let cursor = index;
  while (cursor < command.length) {
    while (cursor < command.length && isWhitespace(command[cursor]!)) {cursor++;}
    if (cursor >= command.length) {return cursor;}

    const word = readWord(command, cursor);
    if (!word) {return cursor;}

    if (isAssignment(word.text)) {
      cursor = word.end;
      continue;
    }

    if (!word.text.startsWith("-") || word.text === "-") {
      return cursor;
    }

    if (wrapper === "env" || PRIVILEGE_COMMANDS.has(wrapper)) {
      return cursor;
    }

    cursor = word.end;
    if (wrapperTakesOptionArg(wrapper, word.text)) {
      while (cursor < command.length && isWhitespace(command[cursor]!)) {cursor++;}
      const optionArg = readWord(command, cursor);
      if (optionArg) {cursor = optionArg.end;}
    }
  }
  return cursor;
}

/**
 * Returns whether a wrapper option consumes a following argument.
 */
function wrapperTakesOptionArg(wrapper: string, option: string): boolean {
  if (option.includes("=")) {return false;}
  if (wrapper === "nice") {return option === "-n" || option === "--adjustment";}
  if (wrapper === "xargs") {
    return option === "-I"
      || option === "-n"
      || option === "-P"
      || option === "-E"
      || option === "-L"
      || option === "-s";
  }
  return false;
}

/**
 * Emits network, destructive, executes, or other warnings for a command name.
 */
function emitCommandWarning(
  name: string,
  start: number,
  end: number,
  warnings: ShellWarning[]
): void {
  if (name === "mkfs" || name.startsWith("mkfs.")) {
    warnings.push({ category: "destructive", start, end });
    return;
  }
  if (EXECUTES_COMMANDS.has(name)) {
    warnings.push({ category: "executes", start, end });
    return;
  }
  if (OTHER_COMMANDS.has(name)) {
    warnings.push({ category: "other", start, end });
    return;
  }
  if (NETWORK_COMMANDS.has(name)) {
    warnings.push({ category: "network", start, end });
    return;
  }
  if (DESTRUCTIVE_COMMANDS.has(name)) {
    warnings.push({ category: "destructive", start, end });
  }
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
    if (startsWith(command, index, "$((") && index + 3 <= end) {
      const close = findArithmeticClose(command, index + 3);
      index = close === -1 || close > end ? end : close;
      continue;
    }
    if (startsWith(command, index, "$(") && index + 2 <= end) {
      const next = scanGroup(command, index, index + 2, offset, warnings);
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
  let index = start;
  while (index < command.length-1) {
    if (command[index] === ")" && command[index+1] === ")") {
      return index+2;
    }
    index++;
  }
  return -1;
}

/**
 * Returns the index after skipping a comment (#...).
 */
function skipComment(command: string, index: number): number {
  while (index < command.length && command[index] !== "\n") {index++;}
  return index;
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
  const slash = text.lastIndexOf("/");
  return slash >= 0 ? text.slice(slash+1) : text;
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
 * Returns whether command starts with value at index.
 */
function startsWith(command: string, index: number, value: string): boolean {
  return command.startsWith(value, index);
}

/**
 * Removes duplicate warnings and sorts them by position.
 */
function dedupeWarnings(warnings: ShellWarning[]): ShellWarning[] {
  const seen = new Set<string>();
  const unique: ShellWarning[] = [];
  for (const warning of warnings) {
    const key = `${warning.category}:${warning.start}:${warning.end}`;
    if (seen.has(key)) {continue;}
    seen.add(key);
    unique.push(warning);
  }
  unique.sort((left, right) => (
    left.start - right.start
    || left.end - right.end
    || left.category.localeCompare(right.category)
  ));
  return unique;
}
