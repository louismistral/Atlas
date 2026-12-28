// [Atlas] A35 : By thread, le graphe de ce qui entre dans le contexte de la session : une ligne par lecture, de haut en
// bas dans l'ordre, sa barre en couleur pour ce qui est entré, en gris pour le reste du fichier. Un compactage est une
// limite : ce qui est au-dessus est sorti du contexte.
import {
  deriveLatestContextWindowSnapshot,
  keptProviderTurns,
  latestProviderTurnTokenUsage,
} from "@t3tools/client-runtime/state/context-window";
import type { GraphThreadEntry } from "@t3tools/contracts/atlas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useEffect, useState } from "react";

import { Spinner } from "../../components/ui/spinner";
import { cn } from "../../lib/utils";
import {
  useQuietThreadProjection,
  useQuietThreadShell,
  useQuietThreadVisibleTurnItems,
} from "../../state/entities";
import { FAMILY_COLORS, GRAPH_FAMILIES } from "./families";
import { followThread, type GraphPane, useGraphView } from "./graphStore";
import { NothingHere } from "./LinksCanvas";
import { type NodeActions, showNodeMenu } from "./nodeClicks";
import {
  filesRead,
  longestRead,
  splitThread,
  type ThreadRow,
  type ThreadSection,
  weighContext,
} from "./thread";
import { formatTokens } from "./tokens";

/** Null : pas encore lu. Rien n'arrive pour une session d'un autre ordinateur, ou pas encore envoyée. */
export function useThreadEntries(thread: ScopedThreadRef | null) {
  const id = thread?.threadId ?? null;
  const [last, setLast] = useState<{
    readonly id: string;
    readonly entries: ReadonlyArray<GraphThreadEntry>;
  } | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- suit la transcription de la session sur le disque
  useEffect(() => {
    if (id === null) return;
    const stop = new AbortController();
    void followThread(id, stop.signal, (entries) => setLast({ id, entries }));
    return () => stop.abort();
  }, [id]);
  return last?.id === id ? last.entries : null;
}

/** Le compteur de T3, celui de la session : tout ce que le modèle a sous les yeux. */
function useContextSize(thread: ScopedThreadRef) {
  const projection = useQuietThreadProjection(thread)?.projection ?? null;
  const items = useQuietThreadVisibleTurnItems(thread);
  const active = projection?.providerThreads.find(
    ({ id }) => id === projection.thread.activeProviderThreadId,
  );
  const usage = latestProviderTurnTokenUsage(
    projection ? keptProviderTurns(projection) : [],
    projection,
    active,
  );
  return deriveLatestContextWindowSnapshot(items, usage, active);
}

const NAMES = new Map(GRAPH_FAMILIES.map(({ id, label }) => [id, label]));
const REST = "text-muted-foreground/40";

function ContextSize(props: {
  readonly thread: ScopedThreadRef;
  readonly weights: ReturnType<typeof weighContext>;
}) {
  const { thread, weights } = props;
  const size = useContextSize(thread);
  const title = useQuietThreadShell(thread)?.title;
  const inFiles = weights.reduce((sum, [, tokens]) => sum + tokens, 0);
  const used = Math.max(size?.usedTokens ?? 0, inFiles);
  const max = Math.max(size?.maxTokens ?? 0, used, 1);
  const parts = [
    ...weights.map(([family, tokens]) => ({
      id: family as string,
      label: NAMES.get(family),
      tokens,
      color: FAMILY_COLORS[family],
    })),
    // Les consignes du modèle, ses outils, la conversation, et ce que les commandes ont répondu d'autre.
    { id: "rest", label: "Everything else", tokens: used - inFiles, color: REST },
  ].filter(({ tokens }) => tokens > 0);
  return (
    <header className="flex flex-col gap-2 px-4 pt-12 pb-3">
      <div className="flex items-baseline gap-3">
        <h2 className="min-w-0 flex-1 truncate text-sm font-medium">{title ?? "Session"}</h2>
        <p className="shrink-0 text-xs text-muted-foreground tabular-nums">
          <span className="text-sm font-medium text-foreground">{formatTokens(used)}</span>
          {size?.maxTokens ? ` of ${formatTokens(size.maxTokens)}` : null} tokens in context
        </p>
      </div>
      <div className="flex h-2 gap-px overflow-hidden rounded-full bg-muted" aria-hidden>
        {parts.map(({ id, tokens, color }) => (
          <span
            key={id}
            className={cn("bg-current", color)}
            style={{ width: `${(tokens / max) * 100}%` }}
          />
        ))}
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-2xs text-muted-foreground tabular-nums">
        {parts.map(({ id, label, tokens, color }) => (
          <li key={id} className="flex items-center gap-1.5">
            <span aria-hidden className={cn("size-2 rounded-full bg-current", color)} />
            {label} {formatTokens(tokens)}
          </li>
        ))}
      </ul>
    </header>
  );
}

const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const folderOf = (path: string) => nameOf(path.slice(0, path.lastIndexOf("/")));
const linesOf = ({ lines }: ThreadRow["read"]) =>
  lines === undefined ? null : lines[0] === lines[1] ? `${lines[0]}` : `${lines[0]}–${lines[1]}`;
const TIME: Intl.DateTimeFormatOptions = {
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
};

function Row(props: {
  readonly row: ThreadRow;
  readonly longest: number;
  readonly isSelected: boolean;
  readonly onOpen: (path: string, line?: number) => void;
  readonly onHover: (row: ThreadRow | null) => void;
  readonly onAddToChat: NodeActions["onAddToChat"];
}) {
  const { row, longest, isSelected, onOpen, onHover, onAddToChat } = props;
  const { read, file } = row;
  const { path, tokens, full } = read;
  const lines = linesOf(read);
  const width = (value: number) => `${Math.min(1, value / longest) * 100}%`;
  return (
    <button
      type="button"
      aria-pressed={isSelected}
      className={cn(
        "grid h-6 w-full grid-cols-[minmax(0,1fr)_minmax(0,1fr)_3rem] items-center gap-3 rounded-md px-2 text-start text-xs hover:bg-accent @2xl:grid-cols-[17rem_minmax(0,1fr)_6rem]",
        isSelected && "bg-accent",
      )}
      // Hors de l'écran, une ligne ne coûte rien : une longue session en a des milliers.
      style={{ contentVisibility: "auto", containIntrinsicSize: "auto 1.5rem" }}
      onClick={() => onOpen(path, read.lines?.[0])}
      onPointerEnter={() => onHover(row)}
      onFocus={() => onHover(row)}
      onBlur={() => onHover(null)}
      onContextMenu={(event) => {
        event.preventDefault();
        showNodeMenu(event, { path, name: file.name }, onAddToChat);
      }}
    >
      <span className="flex min-w-0 items-baseline gap-1.5">
        <span className="min-w-0 truncate">{file.name}</span>
        <span className="min-w-0 shrink-[3] truncate text-2xs text-muted-foreground">
          {lines ?? folderOf(path)}
        </span>
      </span>
      <span className="relative h-2">
        {full > tokens ? (
          <span
            className={cn(
              "absolute inset-y-0 bg-muted-foreground/20",
              full <= longest && "rounded-e-sm",
            )}
            style={{ width: width(full) }}
          />
        ) : null}
        <span
          className={cn("absolute inset-y-0 rounded-e-sm bg-current", FAMILY_COLORS[file.family])}
          style={{ width: width(tokens), minWidth: 2 }}
        />
      </span>
      <span className="truncate text-end text-muted-foreground tabular-nums">
        <span className="text-foreground">{formatTokens(tokens)}</span>
        {full > tokens ? (
          <span className="hidden @2xl:inline">{` of ${formatTokens(full)}`}</span>
        ) : null}
      </span>
    </button>
  );
}

function Compacted({ end }: { readonly end: NonNullable<ThreadSection["end"]> }) {
  return (
    <div className="my-3 flex items-center gap-3 px-2 text-2xs text-muted-foreground tabular-nums">
      <span className="h-px flex-1 bg-border" />
      {end.before > 0
        ? `Compacted, ${formatTokens(end.before)} to ${formatTokens(end.after)} tokens`
        : "Compacted"}
      <span className="h-px flex-1 bg-border" />
    </div>
  );
}

function Hint({ row }: { readonly row: ThreadRow }) {
  const { read } = row;
  const lines = linesOf(read);
  const parts = [
    read.full > read.tokens
      ? `${formatTokens(read.tokens)} of ${formatTokens(read.full)} tokens`
      : `${formatTokens(read.tokens)} tokens`,
    lines && `lines ${lines}`,
    read.isLoaded && "loaded automatically",
    read.at > 0 && new Date(read.at).toLocaleString("en-US", TIME),
  ].filter(Boolean);
  return (
    <div className="pointer-events-none absolute bottom-15 left-2 flex max-w-[calc(100%-1rem)] rounded-md border border-border/60 bg-popover px-2 py-1 text-xs text-popover-foreground @5xl:bottom-2 @5xl:max-w-[calc(50%-12rem)]">
      <span className="truncate">{read.path}</span>
      <span className="shrink-0 whitespace-pre text-muted-foreground">{` · ${parts.join(" · ")}`}</span>
    </div>
  );
}

export function ThreadGraph(props: {
  readonly pane: GraphPane;
  readonly thread: ScopedThreadRef | null;
  readonly entries: ReadonlyArray<GraphThreadEntry> | null;
  /** Le fichier ouvert à côté, en chemin complet : toutes ses lectures sont marquées. */
  readonly selected: string | null;
  readonly onOpen: (path: string, line?: number) => void;
  readonly onAddToChat: NodeActions["onAddToChat"];
}) {
  const { pane, thread, entries, selected, onOpen, onAddToChat } = props;
  const view = useGraphView(pane);
  const [hovered, setHovered] = useState<ThreadRow | null>(null);

  if (thread === null)
    return <NothingHere>Open a session, then come back: this shows what it reads.</NothingHere>;
  if (entries === null) return <Spinner className="m-auto size-4" />;
  const files = filesRead(entries);
  const sections = splitThread(entries, files, view.thread);
  const longest = longestRead(sections);
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <ContextSize thread={thread} weights={weighContext(entries, files)} />
      {/* À l'envers, la liste s'ouvre sur sa fin et y reste quand une lecture arrive. */}
      <div
        className="flex min-h-0 flex-1 flex-col-reverse overflow-y-auto"
        onPointerLeave={() => setHovered(null)}
      >
        <div className="mb-auto px-2 pb-16">
          {sections.map(({ id, rows, end }) => (
            <section key={id}>
              <div className={cn(end !== null && "opacity-45")}>
                {rows.map((row) => (
                  <Row
                    key={row.id}
                    row={row}
                    longest={longest}
                    isSelected={row.read.path === selected}
                    onOpen={onOpen}
                    onHover={setHovered}
                    onAddToChat={onAddToChat}
                  />
                ))}
              </div>
              {end === null ? null : <Compacted end={end} />}
            </section>
          ))}
          {files.size === 0 ? (
            <p className="p-6 text-center text-sm text-muted-foreground">No file read yet.</p>
          ) : null}
        </div>
      </div>
      {hovered ? <Hint row={hovered} /> : null}
    </div>
  );
}
