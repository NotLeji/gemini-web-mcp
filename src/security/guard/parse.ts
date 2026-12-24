// Zero-dependency shell tokenizer/parser adapted from Snowgate for gwmcp's command guard.
// Parses quotes, escapes, pipelines, chains, redirects, heredocs, subshells, and command substitutions.

export type Word = {
  text: string;
  expands: boolean;
  glob: boolean;
  vars: string[];
  assignName: string | undefined;
};

export type Redirect = {
  op: string;
  target: Word | undefined;
};

export type Separator = ";" | "&&" | "||" | "|" | "&" | "end";

export type SimpleCommand = {
  words: Word[];
  redirects: Redirect[];
  subs: SimpleCommand[][];
  next: Separator;
};

export type Parsed =
  | { kind: "ok"; commands: SimpleCommand[] }
  | { kind: "unparseable"; reason: string };

const MAX_DEPTH = 8;
const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const NAME_START = /[A-Za-z_]/;
const NAME_CHAR = /[A-Za-z0-9_]/;
const SPECIAL_VAR = /[0-9@*#?$!_-]/;
const DIGITS = /^[0-9]+$/;
const BRACKET_GLOB = /\[[^\]]*\]/;
const BRACE_GLOB = /\{[^{}]*(,|\.\.)[^{}]*\}/;
const BRACE_VAR = /^[#!]?([A-Za-z_][A-Za-z0-9_]*|[0-9]+|[@*#?$!_-])/;

const CONTROL_KEYWORDS = new Set([
  "if",
  "then",
  "else",
  "elif",
  "fi",
  "do",
  "done",
  "while",
  "until",
  "for",
  "case",
  "esac",
  "{",
  "}",
  "!",
]);

class Unparseable extends Error {}

export function parseCommand(command: string): Parsed {
  try {
    const parser = new Parser(command, 0);
    const commands = parser.sequence(false);
    if (parser.pos < command.length) {
      throw new Unparseable("unexpected )");
    }
    return { kind: "ok", commands };
  } catch (err) {
    if (err instanceof Unparseable) {
      return { kind: "unparseable", reason: err.message };
    }
    throw err;
  }
}

export function isControlKeyword(word: Word): boolean {
  return !word.expands && CONTROL_KEYWORDS.has(word.text);
}

class Parser {
  pos = 0;
  private readonly src: string;
  private readonly depth: number;
  private pendingHeredocs: string[] = [];

  constructor(src: string, depth: number) {
    if (depth > MAX_DEPTH) {
      throw new Unparseable("nested too deeply");
    }
    this.src = src;
    this.depth = depth;
  }

  private peek(offset = 0): string {
    return this.src[this.pos + offset] ?? "";
  }

  private consumePendingHeredocs(): void {
    while (this.pendingHeredocs.length > 0 && this.pos < this.src.length) {
      const delimiter = this.pendingHeredocs.shift()!;
      while (this.pos < this.src.length) {
        const lineEnd = this.src.indexOf("\n", this.pos);
        const line =
          lineEnd === -1 ? this.src.slice(this.pos) : this.src.slice(this.pos, lineEnd);
        this.pos = lineEnd === -1 ? this.src.length : lineEnd + 1;
        if (line.replace(/^\t+/, "") === delimiter || line === delimiter) {
          break;
        }
      }
    }
  }

  sequence(inParens: boolean): SimpleCommand[] {
    const commands: SimpleCommand[] = [];
    let current = emptyCommand();

    const finish = (sep: Separator) => {
      const empty =
        current.words.length === 0 &&
        current.redirects.length === 0 &&
        current.subs.length === 0;
      if (empty) {
        if (sep === "&&" || sep === "||" || sep === "|" || sep === "&") {
          throw new Unparseable(`nothing before ${sep}`);
        }
        const last = commands.at(-1);
        if (
          sep === "end" &&
          last &&
          (last.next === "&&" || last.next === "||" || last.next === "|")
        ) {
          throw new Unparseable(`nothing after ${last.next}`);
        }
        return;
      }
      current.next = sep;
      commands.push(current);
      current = emptyCommand();
    };

    while (this.pos < this.src.length) {
      const c = this.peek();
      if (c === " " || c === "\t") {
        this.pos++;
      } else if (c === "\n") {
        this.pos++;
        finish(";");
        this.consumePendingHeredocs();
      } else if (c === "#") {
        while (this.pos < this.src.length && this.peek() !== "\n") {
          this.pos++;
        }
      } else if (c === ";") {
        if (this.peek(1) === ";" || this.peek(1) === "&") {
          this.pos += 2;
          finish(";");
        } else {
          this.pos++;
          finish(";");
        }
      } else if (c === "&" && this.peek(1) === "&") {
        this.pos += 2;
        finish("&&");
      } else if (c === "&" && this.peek(1) === ">") {
        this.redirect(current, "");
      } else if (c === "&") {
        this.pos++;
        finish("&");
      } else if (c === "|") {
        if (this.peek(1) === "|") {
          this.pos += 2;
          finish("||");
        } else {
          this.pos += this.peek(1) === "&" ? 2 : 1;
          finish("|");
        }
      } else if (c === "<" || c === ">") {
        this.redirect(current, "");
      } else if (c === "(") {
        this.pos++;
        const inner = new Parser(this.src, this.depth + 1);
        inner.pos = this.pos;
        current.subs.push(inner.sequence(true));
        this.pos = inner.pos;
      } else if (c === ")") {
        if (!inParens) {
          throw new Unparseable("unexpected )");
        }
        this.pos++;
        finish("end");
        return commands;
      } else {
        const word = this.word(current);
        if (DIGITS.test(word.raw) && (this.peek() === "<" || this.peek() === ">")) {
          this.redirect(current, word.raw);
        } else {
          current.words.push(word.word);
        }
      }
    }
    if (inParens) {
      throw new Unparseable("unclosed (");
    }
    finish("end");
    return commands;
  }

  private redirect(cmd: SimpleCommand, fd: string): void {
    const two = this.src.slice(this.pos, this.pos + 2);
    const three = this.src.slice(this.pos, this.pos + 3);
    let op: string;
    if (three === "<<<") {
      op = "<<<";
    } else if (three === "<<-") {
      op = "<<-";
    } else if (two === "<<") {
      op = "<<";
    } else if (two === "<(" || two === ">(") {
      this.pos += 2;
      const inner = new Parser(this.src, this.depth + 1);
      inner.pos = this.pos;
      cmd.subs.push(inner.sequence(true));
      this.pos = inner.pos;
      return;
    } else if (three === "&>>") {
      op = "&>>";
    } else if (two === "&>") {
      op = "&>";
    } else if (two === ">>") {
      op = ">>";
    } else if (two === ">|") {
      op = ">";
    } else if (two === "<>") {
      op = "<>";
    } else if (two === ">&" || two === "<&") {
      op = ">&";
    } else {
      op = this.peek();
    }

    this.pos += op === ">&" ? 2 : op.length;
    if (two === ">|") {
      this.pos++;
    }

    if (op === ">&") {
      const m = /^([0-9]+|-)/.exec(this.src.slice(this.pos));
      if (m) {
        this.pos += m[0].length;
        cmd.redirects.push({ op: "dup", target: undefined });
        return;
      }
      op = "&>";
    }

    while (this.peek() === " " || this.peek() === "\t") {
      this.pos++;
    }
    const c = this.peek();
    if (c === "" || c === "\n" || ";&|<>()".includes(c)) {
      throw new Unparseable(`no file after ${fd}${op}`);
    }
    const targetWord = this.word(cmd).word;
    if (op === "<<" || op === "<<-") {
      this.pendingHeredocs.push(targetWord.text);
    }
    cmd.redirects.push({ op, target: targetWord });
  }

  private word(cmd: SimpleCommand): { word: Word; raw: string } {
    let text = "";
    let raw = "";
    let expands = false;
    let glob = false;
    let plainSoFar = true;
    let assignName: string | undefined;
    const vars: string[] = [];

    const decodeAnsiC = (): string => {
      // Called when current position is at $'
      this.pos += 2;
      let out = "";
      while (this.pos < this.src.length) {
        const ch = this.peek();
        if (ch === "'") {
          this.pos++;
          return out;
        }
        if (ch === "\\") {
          const esc = this.peek(1);
          if (esc === "") {
            throw new Unparseable("unclosed $' quote");
          }
          this.pos += 2;
          if (esc === "n") out += "\n";
          else if (esc === "r") out += "\r";
          else if (esc === "t") out += "\t";
          else if (esc === "a") out += "\x07";
          else if (esc === "b") out += "\b";
          else if (esc === "e" || esc === "E") out += "\x1b";
          else if (esc === "f") out += "\f";
          else if (esc === "v") out += "\v";
          else if (esc === "x") {
            const m = /^[0-9A-Fa-f]{1,2}/.exec(this.src.slice(this.pos));
            if (m) {
              out += String.fromCharCode(Number.parseInt(m[0], 16));
              this.pos += m[0].length;
            } else {
              out += "\\x";
            }
          } else if (esc === "u" || esc === "U") {
            const maxDigits = esc === "u" ? 4 : 8;
            const m = new RegExp(`^[0-9A-Fa-f]{1,${maxDigits}}`).exec(this.src.slice(this.pos));
            if (m) {
              const cp = Number.parseInt(m[0], 16);
              if (cp > 0x10ffff) {
                throw new Unparseable("invalid unicode escape");
              }
              out += String.fromCodePoint(cp);
              this.pos += m[0].length;
            } else {
              out += `\\${esc}`;
            }
          } else if (/[0-7]/.test(esc)) {
            const m = /^[0-7]{0,2}/.exec(this.src.slice(this.pos));
            const oct = esc + (m?.[0] ?? "");
            out += String.fromCharCode(Number.parseInt(oct, 8) & 0xff);
            this.pos += m?.[0]?.length ?? 0;
          } else {
            out += esc;
          }
        } else {
          out += ch;
          this.pos++;
        }
      }
      throw new Unparseable("unclosed $' quote");
    };

    const expansion = (inQuotes: boolean) => {
      const next = this.peek(1);
      if (next === "(") {
        if (this.peek(2) === "(") {
          const start = this.pos;
          this.pos += 3;
          let parenDepth = 0;
          let closed = false;
          while (this.pos < this.src.length) {
            const ch = this.peek();
            if (ch === ")" && this.peek(1) === ")" && parenDepth === 0) {
              this.pos += 2;
              closed = true;
              break;
            }
            if (ch === "$" && this.peek(1) === "(" && this.peek(2) !== "(") {
              this.pos += 2;
              const inner = new Parser(this.src, this.depth + 1);
              inner.pos = this.pos;
              cmd.subs.push(inner.sequence(true));
              this.pos = inner.pos;
              continue;
            }
            if (ch === "`") {
              backtick();
              continue;
            }
            if (ch === "(") parenDepth++;
            else if (ch === ")" && parenDepth > 0) parenDepth--;
            this.pos++;
          }
          if (!closed) {
            throw new Unparseable("unclosed $((");
          }
          text += this.src.slice(start, this.pos);
          expands = true;
          plainSoFar = false;
          return;
        }
        this.pos += 2;
        const inner = new Parser(this.src, this.depth + 1);
        inner.pos = this.pos;
        cmd.subs.push(inner.sequence(true));
        text += this.src.slice(this.pos - 2, inner.pos);
        this.pos = inner.pos;
        expands = true;
      } else if (next === "{") {
        const close = this.src.indexOf("}", this.pos + 2);
        if (close < 0) {
          throw new Unparseable("unclosed ${");
        }
        const body = this.src.slice(this.pos + 2, close);
        const m = BRACE_VAR.exec(body);
        if (m?.[1]) {
          vars.push(m[1]);
        }
        text += this.src.slice(this.pos, close + 1);
        this.pos = close + 1;
        expands = true;
      } else if (next === "'" && !inQuotes) {
        const decoded = decodeAnsiC();
        text += decoded;
        raw += "_".repeat(decoded.length);
        plainSoFar = false;
        return;
      } else if (next === '"' && !inQuotes) {
        this.pos++;
        plainSoFar = false;
        return;
      } else if (next === "'" || next === '"') {
        text += "$";
        this.pos++;
      } else if (NAME_START.test(next)) {
        let end = this.pos + 1;
        while (end < this.src.length && NAME_CHAR.test(this.src[end]!)) {
          end++;
        }
        vars.push(this.src.slice(this.pos + 1, end));
        text += this.src.slice(this.pos, end);
        this.pos = end;
        expands = true;
      } else if (next !== "" && SPECIAL_VAR.test(next)) {
        vars.push(next);
        text += `$${next}`;
        this.pos += 2;
        expands = true;
      } else {
        text += "$";
        this.pos++;
        return;
      }
      plainSoFar = false;
    };

    const backtick = () => {
      let body = "";
      let i = this.pos + 1;
      for (;;) {
        const ch = this.src[i];
        if (ch === undefined) {
          throw new Unparseable("unclosed backtick");
        }
        if (ch === "`") {
          break;
        }
        if (
          ch === "\\" &&
          (this.src[i + 1] === "`" || this.src[i + 1] === "\\" || this.src[i + 1] === "$")
        ) {
          body += this.src[i + 1];
          i += 2;
          continue;
        }
        body += ch;
        i++;
      }
      const inner = new Parser(body, this.depth + 1);
      cmd.subs.push(inner.sequence(false));
      text += this.src.slice(this.pos, i + 1);
      this.pos = i + 1;
      expands = true;
      plainSoFar = false;
    };

    while (this.pos < this.src.length) {
      const c = this.peek();
      if (c === " " || c === "\t" || c === "\n" || ";&|<>()".includes(c)) {
        break;
      }
      if (c === "\\") {
        const next = this.peek(1);
        if (next === "") {
          throw new Unparseable("trailing backslash");
        }
        this.pos += 2;
        if (next === "\n") {
          continue;
        }
        text += next;
        raw += "_";
        plainSoFar = false;
      } else if (c === "'") {
        const close = this.src.indexOf("'", this.pos + 1);
        if (close < 0) {
          throw new Unparseable("unclosed single quote");
        }
        const body = this.src.slice(this.pos + 1, close);
        text += body;
        raw += "_".repeat(body.length);
        this.pos = close + 1;
        plainSoFar = false;
      } else if (c === '"') {
        this.pos++;
        plainSoFar = false;
        for (;;) {
          const d = this.peek();
          if (d === "") {
            throw new Unparseable("unclosed double quote");
          }
          if (d === '"') {
            this.pos++;
            break;
          }
          if (d === "\\") {
            const next = this.peek(1);
            if (next === "") {
              throw new Unparseable("unclosed double quote");
            }
            if ("$`\"\\\n".includes(next)) {
              if (next !== "\n") {
                text += next;
              }
              this.pos += 2;
            } else {
              text += "\\";
              this.pos++;
            }
          } else if (d === "$") {
            expansion(true);
          } else if (d === "`") {
            backtick();
          } else {
            text += d;
            this.pos++;
          }
          raw += "_";
        }
      } else if (c === "$") {
        expansion(false);
        raw += "_";
      } else if (c === "`") {
        backtick();
        raw += "_";
      } else {
        if (c === "=" && plainSoFar && assignName === undefined && NAME.test(text)) {
          assignName = text;
        }
        if (c === "*" || c === "?") {
          glob = true;
        }
        text += c;
        raw += c;
        this.pos++;
      }
    }
    if (BRACKET_GLOB.test(raw) || BRACE_GLOB.test(raw)) {
      glob = true;
    }
    return { word: { text, expands, glob, vars, assignName }, raw };
  }
}

function emptyCommand(): SimpleCommand {
  return { words: [], redirects: [], subs: [], next: "end" };
}
