// oxlint-disable effecttsgo/node-builtin-import -- lit le début d'une transcription sur le disque.
// [Atlas] A8 : écarte de l'import une conversation née dans T3 (sinon elle aurait un double) ou lancée
// par un script (claude -p, SDK, codex exec : des dizaines par jour, pas des conversations de Louis).
// Claude écrit son "entrypoint" (t3-code, sdk-cli, sdk-ts…) ; Codex son "originator" (T3 Code, codex_exec…).
import * as NodeFSP from "node:fs/promises";
import * as NodeZlib from "node:zlib";

const HEAD_BYTES = 64 * 1024;

const SKIPPED_ENTRYPOINTS = new Set(["t3-code", "sdk-cli", "sdk-ts", "sdk-py"]);
const SKIPPED_ORIGINATORS = new Set(["T3 Code", "codex_exec"]);

/** Null : ce début ne dit pas d'où vient la session. */
function originOf(head: string): { readonly isSkipped: boolean } | null {
  for (const line of head.split("\n")) {
    const entrypoint = /"entrypoint":"([^"]*)"/.exec(line)?.[1];
    if (entrypoint !== undefined) return { isSkipped: SKIPPED_ENTRYPOINTS.has(entrypoint) };
    const originator = /"originator":"([^"]*)"/.exec(line)?.[1];
    if (originator !== undefined) return { isSkipped: SKIPPED_ORIGINATORS.has(originator) };
  }
  return null;
}
export const isSkippedHead = (head: string) => originOf(head)?.isSkipped ?? false;

/** Codex compresse ses vieilles sessions, par blocs de 128 Ko au plus : le premier se lit en entier ou pas du tout. */
const ZSTD_START_BYTES = 132 * 1024;

/** Le début d'un fichier, sans jamais bloquer le serveur : l'antivirus rend parfois une ouverture lente. */
export async function readStart(file: string, bytes: number): Promise<string> {
  const isCompressed = file.endsWith(".zst");
  const size = isCompressed ? Math.max(bytes, ZSTD_START_BYTES) : bytes;
  const handle = await NodeFSP.open(file, "r");
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(size), 0, size, 0);
    const read = buffer.subarray(0, bytesRead);
    // `flush` accepte une suite manquante.
    const text = isCompressed
      ? NodeZlib.zstdDecompressSync(read, { finishFlush: NodeZlib.constants.ZSTD_e_flush })
      : read;
    return text.toString("utf8");
  } finally {
    await handle.close();
  }
}

export interface TranscriptStart {
  /** Née dans T3, ou lancée par un script. */
  readonly isSkipped: boolean;
  /** Son dossier de travail. */
  readonly cwd: string | null;
}
/** Le premier dossier de travail écrit dans ce texte. */
export function cwdIn(text: string): string | null {
  const raw = /"cwd":"((?:[^"\\]|\\.)*)"/.exec(text)?.[1];
  try {
    return raw === undefined ? null : (JSON.parse(`"${raw}"`) as string);
  } catch {
    return null;
  }
}
// Le début d'une transcription ne change plus : lu une fois. Un début encore incomplet n'est pas retenu.
const starts = new Map<string, TranscriptStart>();

export async function startOf(file: string): Promise<TranscriptStart> {
  const known = starts.get(file);
  if (known) return known;
  // Illisible : on laisse T3 décider.
  const head = await readStart(file, HEAD_BYTES).catch(() => "");
  const origin = originOf(head);
  const start = { isSkipped: origin?.isSkipped ?? false, cwd: cwdIn(head) };
  if (origin && (origin.isSkipped || start.cwd !== null)) starts.set(file, start);
  return start;
}

export const atlasSkipsTranscript = (file: string) =>
  startOf(file).then(({ isSkipped }) => isSkipped);
