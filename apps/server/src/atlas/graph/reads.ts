// oxlint-disable effecttsgo/node-builtin-import -- suit un fichier qui grandit, avec les flux de Node.
// [Atlas] A35 : tout ce qui est entré dans le contexte d'une session, fichier par fichier, dans l'ordre. Pour Claude,
// sa transcription le dit : lectures, commandes, `CLAUDE.md` et skills chargés, compactages. Pour les autres agents,
// ce que T3 a gardé de leurs commandes. Rien n'est écrit.
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import {
  type GraphRead,
  type GraphThreadEntry,
  graphTokens,
  type LoadedContext,
} from "@t3tools/contracts/atlas";

import { findShellReads, type ShellRead } from "./shellReads.ts";

const MAX_BYTES = 2_000_000;
/** Quand rien ne dit la taille d'une image ou d'un PDF. */
const PICTURE_TOKENS = 1_500;
/** Une sortie plus courte que ça ne vaut pas une ligne. */
const LEAST_TOKENS = 10;

const slashed = (path: string) => path.replaceAll("\\", "/");
const home = slashed(NodeOS.homedir());

interface Weight {
  readonly tokens: number;
  readonly lines: number;
}
const weights = new Map<string, { readonly stamp: string; readonly weight: Weight }>();
/** Le fichier tel qu'il est aujourd'hui ; null : il n'est plus là. */
async function weigh(path: string): Promise<Weight | null> {
  try {
    const stat = await NodeFSP.stat(path);
    if (!stat.isFile()) return null;
    if (stat.size > MAX_BYTES) return { tokens: Math.round(stat.size * 0.35), lines: 0 };
    const stamp = `${stat.mtimeMs}:${stat.size}`;
    const known = weights.get(path);
    if (known?.stamp === stamp) return known.weight;
    const text = await NodeFSP.readFile(path, "utf8");
    const weight = { tokens: graphTokens(text), lines: text.replace(/\n$/, "").split("\n").length };
    weights.set(path, { stamp, weight });
    return weight;
  } catch {
    return null;
  }
}

/** `dossier/*.md` : les fichiers qui y sont aujourd'hui. */
async function expandStars(read: ShellRead): Promise<ShellRead[]> {
  const name = NodePath.posix.basename(read.path);
  const folder = NodePath.posix.dirname(read.path);
  if (!/[*?]/.test(read.path)) return [read];
  if (/[*?]/.test(folder)) return [];
  const pattern = new RegExp(
    `^${name
      .replace(/[.+^${}()|[\]\\]/g, "\\$&")
      .replaceAll("*", ".*")
      .replaceAll("?", ".")}$`,
  );
  const found = await NodeFSP.readdir(folder).catch(() => []);
  return found
    .filter((file) => pattern.test(file))
    .map((file) => ({ ...read, path: `${folder}/${file}` }));
}

const MISSING = /no such file|cannot find path|cannot access|introuvable/i;
/**
 * Partage la sortie d'une commande entre les fichiers qu'elle a lus, selon ce qu'ils pèsent : elle ne dit pas où l'un
 * finit et où l'autre commence.
 */
export async function shareOutput(
  script: string,
  output: string,
  { cwd, at }: { readonly cwd: string; readonly at: number },
): Promise<GraphRead[]> {
  const total = graphTokens(output);
  if (total < LEAST_TOKENS) return [];
  const { reads, isOnly } = findShellReads(script, cwd, home);
  const asked = (await Promise.all(reads.map(expandStars))).flat();
  const weighed = (
    await Promise.all(asked.map(async (read) => ({ read, disk: await weigh(read.path) })))
  ).filter(
    ({ read, disk }) =>
      // Supprimé depuis, il compte ; jamais trouvé, non.
      disk !== null ||
      !(MISSING.test(output) && output.includes(NodePath.posix.basename(read.path))),
  );
  const parts = weighed.map(({ read, disk }) => {
    const count = disk?.lines ?? 0;
    const [from, to] =
      read.last === undefined
        ? (read.lines ?? [1, count])
        : [Math.max(1, count - read.last + 1), count];
    const end = Math.min(to, count || to);
    const isWhole = !read.isFiltered && from <= 1 && end >= count;
    const share = isWhole || count === 0 ? 1 : Math.max(0, end - from + 1) / count;
    const expected = read.isFiltered || disk === null ? null : disk.tokens * share;
    return { path: read.path, disk, isWhole, lines: [from, end] as const, expected };
  });
  const known = parts.reduce((sum, { expected }) => sum + (expected ?? 0), 0);
  const unknown = parts.filter(({ expected }) => expected === null).length;
  // Modifié depuis, un fichier n'a plus la même taille : quand la sortie n'est faite que d'eux, c'est elle qui compte.
  const scale =
    known === 0 ? 1 : unknown === 0 && isOnly ? total / known : Math.min(1, total / known);
  const rest = Math.max(0, total - known * scale) / Math.max(1, unknown);
  return parts.flatMap(({ path, disk, isWhole, lines, expected }): GraphRead[] => {
    const tokens = Math.round(
      expected === null ? Math.min(rest, disk?.tokens ?? Infinity) : expected * scale,
    );
    if (tokens < LEAST_TOKENS) return [];
    // Sous ce seuil, la sortie a été coupée : le fichier n'est pas entré en entier.
    const isCut = isWhole && disk !== null && tokens < disk.tokens * 0.7;
    const full = isWhole && !isCut ? tokens : Math.max(tokens, disk?.tokens ?? 0);
    const hasLines = expected !== null && !isWhole && lines[1] !== Number.MAX_SAFE_INTEGER;
    return [{ path, at, tokens, full, ...(hasLines && { lines }) }];
  });
}

interface Block {
  readonly type?: string;
  readonly id?: string;
  readonly name?: string;
  readonly text?: string;
  readonly input?: Readonly<Record<string, unknown>>;
  readonly tool_use_id?: string;
  readonly is_error?: boolean;
  readonly content?: string | ReadonlyArray<Block>;
}
interface ReadFile {
  readonly filePath?: string;
  readonly content?: string;
  readonly startLine?: number;
  readonly numLines?: number;
  readonly totalLines?: number;
  readonly dimensions?: { readonly displayWidth?: number; readonly displayHeight?: number };
}
interface LoadedFile {
  readonly path?: string;
  readonly content?: string;
}
/** Une ligne de la transcription : seulement ce qui sert ici. */
interface TranscriptLine {
  readonly type?: string;
  readonly subtype?: string;
  readonly timestamp?: string;
  readonly cwd?: string;
  readonly isSidechain?: boolean;
  readonly isMeta?: boolean;
  readonly message?: { readonly content?: string | ReadonlyArray<Block> };
  readonly toolUseResult?: { readonly type?: string; readonly file?: ReadFile } | string | null;
  readonly compactMetadata?: { readonly preTokens?: number; readonly postTokens?: number };
  readonly attachment?: {
    readonly type?: string;
    readonly path?: string;
    readonly filename?: string;
    readonly snippet?: string;
    readonly files?: ReadonlyArray<LoadedFile>;
    readonly skills?: ReadonlyArray<LoadedFile>;
    readonly names?: ReadonlyArray<string>;
    readonly content?: string | (LoadedFile & { readonly file?: ReadFile });
  };
}

const textOf = (content: Block["content"]) =>
  typeof content === "string" ? content : (content ?? []).map(({ text }) => text ?? "").join("");
const SKILL = /^Base directory for this skill: ([^\n]+)\n/;
const TOOLS = new Set(["Read", "Bash", "PowerShell"]);

/** Une partie d'un fichier dont on connaît les lignes. */
function readOf(
  path: string,
  at: number,
  text: string,
  file: ReadFile,
  tokens = graphTokens(text),
): GraphRead {
  const from = file.startLine ?? 1;
  const count = file.numLines ?? 0;
  const total = Math.max(file.totalLines ?? 0, from + count - 1);
  if (count === 0 || count >= total) return { path: slashed(path), at, tokens, full: tokens };
  const full = Math.round((tokens * total) / count);
  return { path: slashed(path), at, tokens, full, lines: [from, from + count - 1] };
}

async function readByTool(input: Block["input"], at: number, line: TranscriptLine, result: Block) {
  const path = String(input?.file_path ?? "");
  const text = textOf(result.content);
  const details = typeof line.toolUseResult === "object" ? line.toolUseResult : null;
  if (path === "" || details?.type === "file_unchanged" || text.startsWith("File unchanged"))
    return [];
  const isPicture =
    typeof result.content !== "string" &&
    (result.content ?? []).some(({ type }) => type !== "text");
  if (isPicture) {
    const { displayWidth = 0, displayHeight = 0 } = details?.file?.dimensions ?? {};
    const tokens = Math.round((displayWidth * displayHeight) / 750) || PICTURE_TOKENS;
    return [{ path: slashed(path), at, tokens, full: tokens }];
  }
  // Une session copiée d'une autre n'a plus ces détails : les numéros de ligne du texte les donnent.
  const numbers = [...text.matchAll(/^\s*(\d+)\t/gm)];
  const from = Number(numbers[0]?.[1] ?? 1);
  const file = details?.file ?? {
    startLine: from,
    numLines: numbers.length,
    totalLines: (await weigh(path))?.lines ?? 0,
  };
  return [readOf(path, at, text, file)];
}

/** Suit une session : chaque appel de `update` ajoute ce qui est arrivé depuis le précédent. */
export interface ThreadReads {
  readonly entries: ReadonlyArray<GraphThreadEntry>;
  /** [Atlas] A41 : depuis le dernier compactage, les plugins dont l'agent a reçu les skills. */
  readonly plugins: ReadonlySet<string>;
  readonly update: () => Promise<void>;
}

const SKILL_FILE = /\/SKILL\.md$/i;
/** [Atlas] A41 : un `SKILL.md` compte quel que soit le moyen, s'il est entré en entier ou presque. */
export function loadedNow({
  entries,
  plugins,
}: Pick<ThreadReads, "entries" | "plugins">): LoadedContext {
  const start = entries.findLastIndex((entry) => !("path" in entry)) + 1;
  const skills = new Set<string>();
  for (const entry of entries.slice(start))
    if ("path" in entry && SKILL_FILE.test(entry.path) && entry.tokens >= entry.full * 0.7)
      skills.add(entry.path);
  return { plugins: [...plugins], skills: [...skills] };
}

/** Ajoute des lectures ; un fichier chargé d'office deux fois sans changer n'est là qu'une fois. */
function createEntries() {
  const entries: GraphThreadEntry[] = [];
  const plugins = new Set<string>();
  let loaded = new Map<string, number>();
  return {
    entries,
    plugins,
    add: (reads: ReadonlyArray<GraphRead>) => {
      for (const read of reads) if (read.tokens > 0) entries.push(read);
    },
    load: (path: string | undefined, text: string | undefined, at: number) => {
      if (!path || !text) return;
      const tokens = graphTokens(text);
      const written = slashed(path);
      if (tokens === 0 || loaded.get(written) === tokens) return;
      loaded.set(written, tokens);
      entries.push({ path: written, at, tokens, full: tokens, isLoaded: true });
    },
    compact: (at: number, before = 0, after = 0) => {
      loaded = new Map();
      plugins.clear();
      entries.push({ at, before, after });
    },
  };
}

/** Le début de toute ligne de la conversation ; les autres peuvent peser des mégaoctets. */
const CONVERSATION = Buffer.from('{"parentUuid"');
const USEFUL = [
  '"tool_use"',
  '"tool_result"',
  '"attachment":{',
  '"compact_boundary"',
  "Base directory for this skill",
];

export function followClaude(file: string): ThreadReads {
  const { entries, plugins, add, load, compact } = createEntries();
  const asked = new Map<string, { readonly name: string; readonly input: Block["input"] }>();
  let offset = 0;

  const loadSkill = (text: string, at: number) => {
    const folder = SKILL.exec(text)?.[1];
    if (folder !== undefined) load(`${folder.trim()}/SKILL.md`, text, at);
  };
  const attach = (attachment: NonNullable<TranscriptLine["attachment"]>, at: number) => {
    const { type, content } = attachment;
    if (type === "instructions")
      for (const { path, content: text } of attachment.files ?? []) load(path, text, at);
    if (type === "invoked_skills")
      for (const { content: text } of attachment.skills ?? []) loadSkill(text ?? "", at);
    // Un skill de plugin s'annonce `plugin:skill` ; `dossier/sous-dossier:skill` est celui d'un dossier.
    if (type === "skill_listing")
      for (const name of attachment.names ?? []) {
        const plugin = /^([^/:]+):/.exec(name)?.[1];
        if (plugin !== undefined) plugins.add(plugin);
      }
    if (typeof content === "string" || content === undefined) return;
    if (type === "nested_memory") load(content.path ?? attachment.path, content.content, at);
    const { file: named } = content;
    if (type === "file" && named?.content && attachment.filename)
      add([{ ...readOf(attachment.filename, at, named.content, named), isLoaded: true }]);
  };
  const handle = async (line: TranscriptLine) => {
    if (line.isSidechain) return;
    const at = Date.parse(line.timestamp ?? "") || 0;
    if (line.subtype === "compact_boundary")
      compact(at, line.compactMetadata?.preTokens, line.compactMetadata?.postTokens);
    if (line.attachment) attach(line.attachment, at);
    const content = line.message?.content;
    if (typeof content === "string") {
      if (line.isMeta) loadSkill(content, at);
      return;
    }
    for (const block of content ?? []) {
      const { type, id, name = "", input, tool_use_id: answered = "" } = block;
      if (type === "tool_use" && id !== undefined && TOOLS.has(name))
        asked.set(id, { name, input });
      if (type === "text" && line.isMeta) loadSkill(block.text ?? "", at);
      const call = type === "tool_result" ? asked.get(answered) : undefined;
      if (!call) continue;
      asked.delete(answered);
      if (call.name === "Read") {
        if (!block.is_error) add(await readByTool(call.input, at, line, block));
      } else
        add(
          await shareOutput(String(call.input?.command ?? ""), textOf(block.content), {
            cwd: line.cwd ?? home,
            at,
          }),
        );
    }
  };

  return {
    entries,
    plugins,
    update: async () => {
      const { size } = await NodeFSP.stat(file);
      if (size <= offset) return;
      /** Le début d'une ligne coupée entre deux morceaux ; vide quand elle ne sert à rien. */
      let parts: Buffer[] = [];
      let length = 0;
      const isUseful = (start: Buffer) =>
        start.length < CONVERSATION.length ||
        start.subarray(0, CONVERSATION.length).equals(CONVERSATION);
      const stream = NodeFS.createReadStream(file, {
        start: offset,
        end: size - 1,
        highWaterMark: 1 << 20,
      });
      for await (const chunk of stream as AsyncIterable<Buffer>) {
        let from = 0;
        for (let end = chunk.indexOf(10); end !== -1; end = chunk.indexOf(10, from)) {
          const piece = chunk.subarray(from, end);
          const line = parts.length > 0 ? Buffer.concat([...parts, piece]) : piece;
          offset += length + end - from + 1;
          from = end + 1;
          parts = [];
          length = 0;
          if (
            line.length > CONVERSATION.length &&
            isUseful(line) &&
            USEFUL.some((word) => line.includes(word))
          )
            await handle(JSON.parse(line.toString("utf8")) as TranscriptLine).catch(
              () => undefined,
            );
        }
        const rest = chunk.subarray(from);
        length += rest.length;
        if (parts.length > 0 ? isUseful(parts[0]!) : isUseful(rest)) parts.push(rest);
      }
    },
  };
}

/** Une commande gardée par T3, pour un agent qui n'a pas de transcription lue ici. */
export interface KeptItem {
  readonly id: string;
  readonly type: string;
  readonly at: number;
  readonly input: string;
  readonly output: string;
  readonly before: number;
  readonly after: number;
}
export function followItems(
  cwd: string,
  /** Les commandes terminées et les compactages, dans l'ordre, sans ceux déjà vus. */
  readNew: (seen: ReadonlySet<string>) => Promise<ReadonlyArray<KeptItem>>,
): ThreadReads {
  const { entries, plugins, add, compact } = createEntries();
  const seen = new Set<string>();
  return {
    entries,
    plugins,
    update: async () => {
      for (const item of await readNew(seen)) {
        seen.add(item.id);
        if (item.type === "compaction") compact(item.at, item.before, item.after);
        else add(await shareOutput(item.input, item.output, { cwd, at: item.at }));
      }
    },
  };
}

/** La transcription d'une session Claude, dans le dossier de n'importe quel projet ; la plus récente s'il y en a deux. */
export async function findTranscript(id: string, projects = `${home}/.claude/projects`) {
  if (!/^[\w-]+$/.test(id)) return null;
  const folders = await NodeFSP.readdir(projects).catch(() => []);
  const found = await Promise.all(
    folders.map(async (folder) => {
      const file = `${projects}/${folder}/${id}.jsonl`;
      const stat = await NodeFSP.stat(file).catch(() => null);
      return stat && { file, at: stat.mtimeMs };
    }),
  );
  return found.filter((entry) => entry !== null).toSorted((a, b) => b.at - a.at)[0]?.file ?? null;
}
