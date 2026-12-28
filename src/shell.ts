export type ShellComplexity = "simple" | "piped" | "complex";

/**
 * Shell scan result: complexity and segments.
 *
 * - "simple" commands are separated only by `;`, `&&`, `||`, or newlines.
 * - "piped" commands may be seperated by `|` or `|&`.
 * - "complex" commands contain substitutions, parentheses, bare `&`,
 *   or other unsafe syntax. They are not seperated into segments.
 */
export type ShellCommandAnalysis = {
  complexity: ShellComplexity;
  segments: string[];
};

const COMPLEX: ShellCommandAnalysis = { complexity: "complex", segments: [] };

/**
 * Conservative shell command scanner.
 * This is not a full parser and is biased toward non-simple results.
 *
 * Splits on:
 * - `;`, `&&`, `||`, and newlines outside quotes
 * - `|` and `|&` outside quotes (marks as "piped")
 *
 * Treats as "complex":
 * - Command substitutions like `\`command\`` and `$(command)`
 * - Process substitutions like `<(command)` and `>(command)`
 * - Background `&`, subshells `()`, and unterminated quotes
 */
export function analyzeShellCommand(command: string): ShellCommandAnalysis {
  let quote: "'" | '"' | undefined;
  let index = 0;
  let current = "";
  let complexity: ShellComplexity = "simple";
  const segments: string[] = [];

  const pushCurrent = (): void => {
    const trimmed = current.trim();
    if (trimmed) {segments.push(trimmed);}
    current = "";
  };

  while (index < command.length) {
    const character = command[index]!;

    // inside quote
    if (quote === "'") {
      if (character === "'") {quote = undefined;}
      current += character;
      index++;
      continue;
    }
    if (quote === '"') {
      if (character === "\\") {
        current += character + (command[index+1] ?? "");
        index += 2;
        continue;
      }
      if (character === '"') {
        quote = undefined;
        current += character;
        index++;
        continue;
      }
      if (character === "`") {return COMPLEX;}
      if (character === "$" && command[index+1] === "(") {return COMPLEX;}
      current += character;
      index++;
      continue;
    }

    // escape character
    if (character === "\\") {
      current += character + (command[index+1] ?? "");
      index += 2;
      continue;
    }

    // start quote
    if (character === "'") {
      quote = "'";
      current += character;
      index++;
      continue;
    }
    if (character === '"') {
      quote = '"';
      current += character;
      index++;
      continue;
    }

    if (character === "`") {return COMPLEX;}
    if (character === "$" && command[index+1] === "(") {return COMPLEX;}
    if (character === "(" || character === ")") {return COMPLEX;}

    // simple separators
    if (character === ";") {
      pushCurrent();
      index++;
      continue;
    }
    if (character === "&") {
      if (command[index+1] !== "&") {return COMPLEX;}
      pushCurrent();
      index += 2;
      continue;
    }
    if (character === "|") {
      pushCurrent();
      if (command[index+1] === "|") {
        index += 2;
        continue;
      }
      complexity = "piped";
      index += command[index+1] === "&" ? 2 : 1;
      continue;
    }
    if (character === "\n" || character === "\r") {
      pushCurrent();
      if (character === "\r" && command[index+1] === "\n") {index += 2;}
      else {index++;}
      continue;
    }

    current += character;
    index++;
  }

  // Unterminated quotes are unsafe to reason about.
  if (quote !== undefined) {return COMPLEX;}

  pushCurrent();
  return {
    complexity,
    segments: segments.length > 0 ? segments : [""],
  };
}
