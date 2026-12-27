// oxlint-disable effecttsgo/node-builtin-import -- chemins, sans toucher au disque.
// [Atlas] A35 : les fichiers qu'une commande affiche en entier ou par lignes : `cat`, `head`, `tail`, `sed -n`, et
// `Get-Content` de PowerShell. Un agent lit bien plus par la console que par son outil de lecture. Logique pure.
// shortcut: ni `grep`, ni `awk`, ni les scripts : ils montrent des bouts choisis, pas un fichier. À ajouter si ça manque.
import * as NodePath from "node:path";

export interface ShellRead {
  /** Complet, avec `/` ; peut contenir `*` dans son nom. */
  readonly path: string;
  /** De la première à la dernière ligne ; `last` : les dernières. */
  readonly lines?: readonly [from: number, to: number];
  readonly last?: number;
  /** Une autre commande en a gardé une partie : on ne sait pas laquelle. */
  readonly isFiltered: boolean;
}
interface ShellReads {
  readonly reads: ReadonlyArray<ShellRead>;
  /** Rien d'autre dans la commande n'écrit grand-chose : la sortie est ce que contiennent ces fichiers. */
  readonly isOnly: boolean;
}
interface Command {
  readonly words: ReadonlyArray<string>;
  /** Reçoit la sortie de la précédente. */
  readonly isPiped: boolean;
  /** Sa sortie part dans un fichier. */
  readonly isWritten: boolean;
}

const HEREDOC = /<<-?\s*(['"]?)(\w+)\1([^\n]*)\n[\s\S]*?\n\s*\2(?=\n|$)/g;
const HERE_STRING = /@(['"])\r?\n[\s\S]*?\n\1@/g;

/** Découpe un script de bash ou de PowerShell : assez pour les commandes qui lisent, pas pour tout le langage. */
function splitCommands(source: string): Command[] {
  const script = source.replace(HEREDOC, "$3").replace(HERE_STRING, "''");
  const commands: Command[] = [];
  let words: string[] = [];
  let word: string | null = null;
  let isPiped = false;
  let isWritten = false;
  let skipsNext = false;
  /** `$(…)` : ce qu'elle donne ne se lit pas ici. Rend la place de sa dernière parenthèse. */
  const endOfInner = (start: number) => {
    let depth = 0;
    for (let at = start; at < script.length; at += 1) {
      if (script[at] === "(") depth += 1;
      else if (script[at] === ")" && --depth === 0) return at;
    }
    return script.length;
  };
  const endWord = () => {
    if (word !== null && !skipsNext) words.push(word);
    if (word !== null) skipsNext = false;
    word = null;
  };
  const endCommand = (intoPipe = false) => {
    endWord();
    if (words.length > 0) commands.push({ words, isPiped, isWritten });
    words = [];
    isWritten = false;
    skipsNext = false;
    isPiped = intoPipe;
  };
  for (let at = 0; at < script.length; at += 1) {
    const char = script[at]!;
    const next = script[at + 1] ?? "";
    if (char === "'") {
      const end = script.indexOf("'", at + 1);
      const stop = end === -1 ? script.length : end;
      word = (word ?? "") + script.slice(at + 1, stop);
      at = stop;
    } else if (char === '"') {
      word ??= "";
      for (at += 1; at < script.length && script[at] !== '"'; at += 1) {
        if (script[at] === "$" && script[at + 1] === "(") {
          at = endOfInner(at + 1);
          word += "$()";
          continue;
        }
        if (script[at] === "\\" && /["\\$`]/.test(script[at + 1] ?? "")) at += 1;
        word += script[at];
      }
    } else if (char === "\\" && /[\s"'$&|;()]/.test(next)) {
      if (next === "\n") endWord();
      else word = (word ?? "") + next;
      at += 1;
    } else if (char === "$" && next === "(") {
      at = endOfInner(at + 1);
      word = `${word ?? ""}$()`;
    } else if (char === "$" && next === "{") {
      const end = Math.max(at, script.indexOf("}", at));
      word = `${word ?? ""}$${script.slice(at + 2, end)}`;
      at = end;
    } else if (char === "\n" || ";(){}".includes(char)) endCommand();
    else if (/\s/.test(char)) endWord();
    else if (char === "&") {
      endCommand();
      if (next === "&") at += 1;
    } else if (char === "|") {
      endCommand(next !== "|");
      if (next === "|") at += 1;
    } else if (char === ">") {
      const isError = word === "2";
      if (isError || word === "1" || word === "*") word = null;
      endWord();
      if (next === ">") at += 1;
      if (script[at + 1] === "&") at += 2;
      else {
        isWritten ||= !isError;
        skipsNext = true;
      }
    } else if (char === "<") {
      endWord();
      skipsNext = true;
    } else if (char === "#" && word === null) {
      const end = script.indexOf("\n", at);
      at = end === -1 ? script.length : end - 1;
    } else word = (word ?? "") + char;
  }
  endCommand();
  return commands;
}

interface Asked extends Pick<ShellRead, "lines" | "last"> {
  readonly files: ReadonlyArray<string>;
  readonly isFiltered?: boolean;
}
const whole = Number.MAX_SAFE_INTEGER;
const isOption = (word: string) => /^-./.test(word);
const isCount = (word: string | undefined) => word !== undefined && /^\+?\d+$/.test(word);

/** `head -40 x`, `tail -n 20 x`. */
function askedByCount(verb: string, args: ReadonlyArray<string>): Asked {
  const files: string[] = [];
  let count = "10";
  let isFiltered = false;
  for (let at = 0; at < args.length; at += 1) {
    const word = args[at]!;
    const given = /^-(?:n|-lines=)?(\+?\d+)$/.exec(word)?.[1];
    if (given !== undefined) count = given;
    else if (/^-(?:n|c|-lines|-bytes)$/.test(word) && isCount(args[at + 1])) {
      isFiltered ||= /c|bytes/.test(word);
      count = args[(at += 1)]!;
    } else if (!isOption(word)) files.push(word);
  }
  const lines = Number(count);
  if (isFiltered) return { files, isFiltered };
  if (verb === "head") return { files, lines: [1, lines] };
  return count.startsWith("+") ? { files, lines: [lines, whole] } : { files, last: lines };
}

/** `sed -n '10,60p' x` ; sans `-n`, tout le fichier passe. */
function askedBySed(args: ReadonlyArray<string>): Asked | null {
  if (args.some((word) => /^-[a-z]*i/.test(word))) return null;
  const isSilent = args.some((word) => /^-[a-z]*n/.test(word));
  const [script = "", ...files] = args.filter((word) => !isOption(word));
  if (!isSilent) return { files };
  const [, from, to] = /^\s*(\d+)(?:,(\d+|\$))?p;?\s*$/.exec(script) ?? [];
  if (from === undefined) return { files, isFiltered: true };
  return { files, lines: [Number(from), to === "$" ? whole : Number(to ?? from)] };
}

const PATH_OPTIONS = /^-(?:path|literalpath)$/i;
const COUNT_OPTIONS = /^-(?:totalcount|head|first|tail|last|skip)$/i;
const VALUE_OPTIONS =
  /^-(?:encoding|delimiter|readcount|stream|filter|include|exclude|erroraction|ea)$/i;
/** `Get-Content -TotalCount 40 'a','b'` ; et `Select-Object -Skip 10 -First 20`, qui n'a pas de fichier. */
function askedByOptions(args: ReadonlyArray<string>): Asked {
  const files: string[] = [];
  const counts: Record<string, number> = {};
  for (let at = 0; at < args.length; at += 1) {
    const word = args[at]!;
    if (COUNT_OPTIONS.test(word) && isCount(args[at + 1])) {
      counts[word.slice(1).toLowerCase()] = Number(args[(at += 1)]);
    } else if (VALUE_OPTIONS.test(word)) at += 1;
    else if (PATH_OPTIONS.test(word) || !isOption(word))
      files.push(...(isOption(word) ? [] : [word]));
  }
  const first = counts.totalcount ?? counts.head ?? counts.first;
  const last = counts.tail ?? counts.last;
  const skip = counts.skip ?? 0;
  if (last !== undefined) return { files, last };
  if (first === undefined && skip === 0) return { files };
  return { files, lines: [skip + 1, first === undefined ? whole : skip + first] };
}

function askedBy(verb: string, args: ReadonlyArray<string>): Asked | null {
  if (/^(?:cat|nl|less|more|bat|type|tac)$/.test(verb))
    return askedByOptions(args.filter((word) => word !== "-"));
  if (verb === "head" || verb === "tail") return askedByCount(verb, args);
  if (verb === "sed") return askedBySed(args);
  return /^(?:get-content|gc)$/.test(verb) ? askedByOptions(args) : null;
}

/** Ce qu'une commande laisse passer de ce qu'elle reçoit. */
function keptBy(
  verb: string,
  args: ReadonlyArray<string>,
): Pick<Asked, "lines" | "last" | "isFiltered"> {
  if (/^(?:cat|nl|tr|out-string|out-host|more|less)$/.test(verb)) return {};
  if (verb === "head" || verb === "tail") return askedByCount(verb, args);
  if (verb === "sed") return askedBySed(args) ?? {};
  if (/^(?:select-object|select)$/.test(verb)) return askedByOptions(args);
  return { isFiltered: true };
}

const SHELL = /(?:^|[\\/])(?:powershell|pwsh|bash|sh|zsh)(?:\.exe)?$/i;
/** N'affichent rien, ou une ligne. */
const QUIET =
  /^(?:echo|printf|pwd|true|export|set|mkdir|sleep|write-output|write-host|\$.*|done|fi|if|foreach|\[.*)$/;
const BEFORE_VERB = /^(?:do|then|else|time|!)$/;

/** `home` : le dossier du compte, avec `/`. */
export function findShellReads(script: string, cwd: string, home: string): ShellReads {
  const isWindows = /^[a-z]:/i.test(home);
  let folder = cwd.replaceAll("\\", "/");
  const resolve = (written: string): string | null => {
    let path = written.replaceAll("\\", "/").replace(/^~(?=\/|$)/, home);
    if (isWindows)
      path = path.replace(/^\/([a-z])(?=\/|$)/i, (_, drive) => `${drive.toUpperCase()}:`);
    // Un chemin réseau enverrait le compte Windows au serveur nommé ; `/tmp` et `/dev` ne sont que dans Git Bash.
    if (path === "" || path.startsWith("//") || (isWindows && path.startsWith("/"))) return null;
    return NodePath.posix.normalize(/^(?:[a-z]:)?\//i.test(path) ? path : `${folder}/${path}`);
  };
  const variables = new Map([
    ["HOME", [home]],
    ["USERPROFILE", [home]],
  ]);
  const expand = (word: string): string[] => {
    const found = /\$(?:env:)?(\w+|\(\))/.exec(word);
    if (!found) return [word];
    const values = found[1] === "PWD" ? [folder] : (variables.get(found[1]!) ?? []);
    const [before, after] = [word.slice(0, found.index), word.slice(found.index + found[0].length)];
    return values.flatMap((value) => expand(before + value + after));
  };
  const list = (words: ReadonlyArray<string>) =>
    words
      .flatMap((word) => word.split(","))
      .filter(Boolean)
      .flatMap(expand);

  const reads: ShellRead[] = [];
  let isOnly = true;
  const commands = splitCommands(script);
  commands.forEach(({ words: written, isPiped, isWritten }, index) => {
    const words = written.slice(
      Math.max(
        0,
        written.findIndex((word) => !BEFORE_VERB.test(word)),
      ),
    );
    const [first = "", ...args] = words;
    const verb = first.toLowerCase();
    // `for f in a b`, `foreach ($f in 'a','b')`, `f=a`, `$f = 'a'`.
    const [name = "", ...rest] = verb === "for" ? args : words;
    if (rest[0] === "in") {
      variables.set(name.replace("$", ""), list(rest.slice(1)));
      return;
    }
    const assigned = /^\$?(\w+)=([\s\S]*)$/.exec(
      rest[0] === "=" ? `${name}=${rest[1] ?? ""}` : first,
    );
    if (assigned) {
      variables.set(assigned[1]!, expand(assigned[2]!));
      return;
    }
    if (/^(?:cd|pushd|set-location|sl)$/.test(verb)) {
      const [target = ""] = expand(args.find((word) => !isOption(word)) ?? "");
      folder = resolve(target) ?? folder;
      return;
    }
    if (isPiped) return;
    if (SHELL.test(first)) {
      const at = args.findIndex((word) => /^-(?:command|l?c)$/i.test(word));
      const inner = findShellReads(at === -1 ? "" : (args[at + 1] ?? ""), folder, home);
      reads.push(...inner.reads);
      isOnly &&= at !== -1 && inner.isOnly;
      return;
    }
    const asked = askedBy(verb, args);
    if (!asked || isWritten) {
      isOnly &&= isWritten || QUIET.test(verb);
      return;
    }
    const isSeveral = asked.files.length > 1 || asked.files.some((file) => /[*?,]/.test(file));
    let { lines, last, isFiltered = false } = asked;
    for (let next = index + 1; commands[next]?.isPiped; next += 1) {
      const command = commands[next]!;
      if (command.isWritten) return;
      const kept = keptBy(command.words[0]!.toLowerCase(), command.words.slice(1));
      const narrows = kept.lines !== undefined || kept.last !== undefined;
      // Plusieurs fichiers à la suite, ou deux coupes : on ne sait plus quelles lignes de qui restent.
      isFiltered ||=
        kept.isFiltered === true || (narrows && (isSeveral || (lines ?? last) !== undefined));
      if (narrows) ({ lines, last } = { lines: undefined, last: undefined, ...kept });
    }
    for (const file of list(asked.files)) {
      const path = resolve(file);
      if (path === null) continue;
      if (isFiltered) reads.push({ path, isFiltered });
      else
        reads.push({
          path,
          isFiltered,
          ...(lines !== undefined && { lines }),
          ...(last !== undefined && { last }),
        });
    }
  });
  return { reads, isOnly };
}
