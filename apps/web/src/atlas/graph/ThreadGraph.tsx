// [Atlas] A35 : By thread, le graphe de ce qui entre dans le contexte de la session. Une ligne par lecture, de haut en
// bas dans l'ordre, autour d'un axe : le fichier à gauche, ses tokens au centre, sa barre à droite, en couleur ce qui
// est entré, en gris le reste du fichier. Au-dessus de la frontière, ce qui est sorti du contexte. En bas, la roue.
import {
  deriveLatestContextWindowSnapshot,
  keptProviderTurns,
  latestProviderTurnTokenUsage,
} from "@t3tools/client-runtime/state/context-window";
import type { GraphCompaction, GraphThreadEntry } from "@t3tools/contracts/atlas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  type CSSProperties,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { Spinner } from "../../components/ui/spinner";
import { cn } from "../../lib/utils";
import {
  useQuietThreadProjection,
  useQuietThreadShell,
  useQuietThreadVisibleTurnItems,
} from "../../state/entities";
import { ContextWheel } from "./ContextWheel";
import { FAMILY_COLORS } from "./families";
import { followThread, type GraphPane, useGraphView } from "./graphStore";
import { NothingHere } from "./LinksCanvas";
import { type NodeActions, showNodeMenu } from "./nodeClicks";
import { filesRead, layoutThread, type ThreadRow, weighThread } from "./thread";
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

/** L'axe : les noms finissent contre les tokens, les barres en partent. */
const COLUMNS = "grid grid-cols-[minmax(0,1fr)_4.5rem_minmax(0,1fr)] items-center text-xs";
const MONO = "text-foreground/70";

interface RowActions {
  readonly onOpen: (path: string, line?: number) => void;
  readonly onAddToChat: NodeActions["onAddToChat"];
}
function Row(
  props: RowActions & {
    readonly row: ThreadRow;
    readonly longest: number;
    readonly isMono: boolean;
    readonly isSelected: boolean;
    readonly onHover: (row: ThreadRow | null) => void;
  },
) {
  const { row, longest, isMono, isSelected, onOpen, onHover, onAddToChat } = props;
  const { read, file, isOut } = row;
  const { path, tokens, full } = read;
  const width = (value: number) => `${Math.min(1, value / longest) * 100}%`;
  return (
    <button
      type="button"
      aria-pressed={isSelected}
      className={cn(
        COLUMNS,
        "size-full rounded-md outline-none hover:bg-foreground/5 hover:opacity-100 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        isSelected && "bg-foreground/8",
        isOut && !isSelected && "opacity-40",
      )}
      onClick={() => onOpen(path, read.lines?.[0])}
      onPointerEnter={() => onHover(row)}
      onFocus={() => onHover(row)}
      onBlur={() => onHover(null)}
      onContextMenu={(event) => {
        event.preventDefault();
        showNodeMenu(event, { path, name: file.name }, onAddToChat);
      }}
    >
      <span className="flex min-w-0 items-baseline justify-end gap-2">
        <span className="min-w-0 shrink-[3] truncate text-2xs text-muted-foreground/70">
          {linesOf(read) ?? folderOf(path)}
        </span>
        <span className="min-w-0 truncate">{file.name}</span>
      </span>
      <span className="text-center text-muted-foreground tabular-nums">{formatTokens(tokens)}</span>
      <span className="relative h-1.5">
        {full > tokens ? (
          <span
            className={cn(
              "absolute inset-y-0 start-0 bg-foreground/10",
              full <= longest && "rounded-e-sm",
            )}
            style={{ width: width(full) }}
          />
        ) : null}
        <span
          className={cn(
            "absolute inset-y-0 start-0 bg-current",
            tokens <= longest && "rounded-e-sm",
            isMono ? MONO : FAMILY_COLORS[file.family],
          )}
          style={{ width: width(tokens), minWidth: 2 }}
        />
      </span>
    </button>
  );
}

function Cut({ end }: { readonly end: GraphCompaction }) {
  return (
    <div className={cn(COLUMNS, "size-full text-muted-foreground opacity-40")}>
      <span className="text-end">Compacted</span>
      <span className="text-center tabular-nums">
        {end.before > end.after ? `−${formatTokens(end.before - end.after)}` : null}
      </span>
      <span className="border-t border-dashed border-foreground/40" />
    </div>
  );
}

/** Mêmes mots et mêmes totaux que les deux moitiés de la roue. */
function Edge({ used, dropped }: { readonly used: number; readonly dropped: number }) {
  return (
    <div className="flex size-full flex-col justify-center gap-3">
      <div className={cn(COLUMNS, "text-muted-foreground")}>
        <span className="text-end">Out of context</span>
        <span className="text-center tabular-nums">{formatTokens(dropped)}</span>
      </div>
      <div className="border-t border-dashed border-foreground/30" />
      <div className={COLUMNS}>
        <span className="text-end">In context</span>
        <span className="text-center tabular-nums">{formatTokens(used)}</span>
      </div>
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
    <p className="pointer-events-none absolute inset-x-4 top-9 flex justify-center text-2xs text-muted-foreground tabular-nums">
      <span className="truncate">{read.path}</span>
      <span className="shrink-0 whitespace-pre">{` · ${parts.join(" · ")}`}</span>
    </p>
  );
}

/** Le pied : la roue, et la barre flottante dessous. */
const SIZES = {
  "--wheel": "min(13rem, 36cqh)",
  "--foot": "calc(var(--wheel) + 4.75rem)",
} as CSSProperties;
/** La liste apparaît sous le titre et s'efface avant la roue. */
const FADE =
  "linear-gradient(transparent 3.25rem, black calc(3.25rem + 16cqh), black calc(100% - var(--foot) - 14cqh), transparent calc(100% - var(--foot)))";
const AIR = { paddingTop: "30cqh", paddingBottom: "calc(var(--foot) + 12cqh)" };
/** En pixels : la liste n'est redessinée que tous les vingt fichiers défilés. */
const STEP = 560;

/** Ce qui arrive en bas ne fait pas bouger ce qu'on lit plus haut. */
function useSteadyScroll(list: RefObject<HTMLDivElement | null>, count: number, height: number) {
  const drawn = useRef({ count, height });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tient le défilement du navigateur quand la liste grandit
  useLayoutEffect(() => {
    const before = drawn.current;
    drawn.current = { count, height };
    const box = list.current;
    if (box && box.scrollTop < 0 && count > before.count)
      box.scrollBy({ top: before.height - height, behavior: "instant" });
  }, [list, count, height]);
}

interface BoardProps extends RowActions {
  readonly pane: GraphPane;
  readonly entries: ReadonlyArray<GraphThreadEntry>;
  /** Le fichier ouvert à côté, en chemin complet : toutes ses lectures sont marquées. */
  readonly selected: string | null;
}
export function ThreadGraph(
  props: Omit<BoardProps, "entries"> & {
    readonly thread: ScopedThreadRef | null;
    readonly entries: BoardProps["entries"] | null;
  },
) {
  const { thread, entries, ...rest } = props;
  if (thread === null)
    return <NothingHere>Open a session, then come back: this shows what it reads.</NothingHere>;
  if (entries === null) return <Spinner className="m-auto size-4" />;
  return <Board key={thread.threadId} thread={thread} entries={entries} {...rest} />;
}

function Board(props: BoardProps & { readonly thread: ScopedThreadRef }) {
  const { pane, thread, entries } = props;
  const { thread: filters } = useGraphView(pane);
  const size = useContextSize(thread);
  const files = filesRead(entries);
  // Calculé ici et passé en props : plus bas, chaque ligne survolée referait tout.
  return (
    <Rows
      {...props}
      hasFiles={files.size > 0}
      layout={layoutThread(entries, files, filters)}
      weight={weighThread(entries, files, size?.usedTokens ?? 0)}
      max={size?.maxTokens ?? null}
    />
  );
}

function Rows(
  props: BoardProps & {
    readonly thread: ScopedThreadRef;
    readonly hasFiles: boolean;
    readonly layout: ReturnType<typeof layoutThread>;
    readonly weight: ReturnType<typeof weighThread>;
    readonly max: number | null;
  },
) {
  const { pane, thread, entries, selected, onOpen, onAddToChat, layout, weight, max } = props;
  const { mono } = useGraphView(pane);
  const title = useQuietThreadShell(thread)?.title;
  const [hovered, setHovered] = useState<ThreadRow | null>(null);
  const [passed, setPassed] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const { items, height, longest } = layout;
  const { inside, outside, used, dropped } = weight;

  useSteadyScroll(list, entries.length, height);

  const margin = window.innerHeight;
  const shown = items.filter(
    ({ fromEnd }) => fromEnd > passed - margin && fromEnd < passed + STEP + margin,
  );
  return (
    <div className="relative min-w-0 flex-1 [container-type:size]" style={SIZES}>
      {/* À l'envers, la liste s'ouvre sur sa fin et y reste quand une lecture arrive. */}
      <div
        ref={list}
        className="absolute inset-0 flex flex-col-reverse overflow-y-auto scrollbar-gutter-both [overflow-anchor:none]"
        style={{ maskImage: FADE }}
        onScroll={({ currentTarget }) =>
          setPassed(Math.floor(-currentTarget.scrollTop / STEP) * STEP)
        }
        onPointerLeave={() => setHovered(null)}
      >
        <div className="mb-auto px-4" style={AIR}>
          <div className="relative mx-auto max-w-200" style={{ height }}>
            {shown.map((item) => (
              <div
                key={item.id}
                className="absolute inset-x-0"
                style={{ top: height - item.fromEnd, height: item.height }}
              >
                {item.kind === "read" ? (
                  <Row
                    row={item}
                    longest={longest}
                    isMono={mono}
                    isSelected={item.read.path === selected}
                    onOpen={onOpen}
                    onHover={setHovered}
                    onAddToChat={onAddToChat}
                  />
                ) : item.kind === "cut" ? (
                  <Cut end={item.end} />
                ) : (
                  <Edge used={used} dropped={dropped} />
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
      <h2 className="pointer-events-none absolute inset-x-40 top-3 truncate text-center text-sm font-medium">
        {title ?? "Session"}
      </h2>
      {hovered ? <Hint row={hovered} /> : null}
      {props.hasFiles ? null : <NothingHere>No file read yet.</NothingHere>}
      <ContextWheel
        inside={inside}
        outside={outside}
        used={used}
        dropped={dropped}
        max={max}
        isMono={mono}
        onScroll={(deltaY) => list.current?.scrollBy({ top: deltaY })}
      />
    </div>
  );
}
