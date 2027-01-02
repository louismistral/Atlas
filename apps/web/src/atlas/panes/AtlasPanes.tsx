// [Atlas] A23 : zone des sessions divisée façon Blender. La zone active (la dernière cliquée) affiche
// la vue normale de T3, celle de l'adresse, avec ses panneaux ; quand un graphe ou le globe a la main, la
// dernière session active garde la sienne. Les autres montrent leur session comme le side chat, avec ses
// détails. À plusieurs zones, l'en-tête de la session active monte dans une barre du haut commune.
import { parseScopedThreadKey } from "@t3tools/client-runtime/environment";
import { useNavigate } from "@tanstack/react-router";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Schema from "effect/Schema";
import { XIcon } from "lucide-react";
import {
  lazy,
  Suspense,
  use,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";

import { BackgroundThreadContext } from "../../components/chat/backgroundThread";
import ChatView from "../../components/ChatView";
import { toastManager } from "../../components/ui/toast";
import { DraftId, useComposerDraftStore } from "../../composerDraftStore";
import { ComposerHandleContext, useComposerHandleContext } from "../../composerHandleContext";
import { collapseExpandedComposerCursor } from "../../composer-logic";
import { getLocalStorageItem, useLocalStorage } from "../../hooks/useLocalStorage";
import { cn } from "../../lib/utils";
import { useRightPanelStore } from "../../rightPanelStore";
import { readProjects, useQuietThreadShellSelector } from "../../state/entities";
import { readPrimaryEnvironmentId } from "../../state/environments";
import { buildThreadRouteParams } from "../../threadRoutes";
import { folderToShow, pathInside, topFolder } from "../graph/graph";
import {
  folderName,
  GRAPH_PANEL,
  graphPanelRef,
  openInGraphPanel,
  setGraphCamera,
  useFolderToOpen,
  useGraphStore,
} from "../graph/graphStore";
import { useGlobeOptions } from "../globe/globeStore";
import { useAtlasNormalMode } from "../modes/AtlasModes";
import {
  addRight,
  closePane,
  contentKey,
  crossingSeparator,
  dragSeparator,
  equalRatios,
  leaves,
  type Pane,
  type PaneContent,
  type PanesState,
  type PaneThread,
  frontPane,
  insertAt,
  isFrontLeaf,
  parsePanes,
  sameThread,
  setLeaf,
  setRatios,
  splitPane,
  withRecent,
} from "./panes";
import { PaneActionsContext, TopBarContext } from "./paneActions";

const AtlasGraphPane = lazy(() => import("../graph/AtlasGraphPane")); // [Atlas] A35
const AtlasGlobePane = lazy(() => import("../globe/AtlasGlobePane")); // [Atlas] A36
const TEXT = Schema.String;

// [Atlas] A35 : au démarrage, oublie les fichiers ouverts dans les graphes dont la zone n'existe plus.
{
  const open = leaves(parsePanes(getLocalStorageItem("atlas:panes", TEXT) ?? "", null).root);
  for (const key of Object.keys(useRightPanelStore.getState().byThreadKey)) {
    const panel = parseScopedThreadKey(key);
    if (
      panel?.threadId.startsWith(GRAPH_PANEL) &&
      !open.some(({ id }) => panel.threadId.startsWith(`${GRAPH_PANEL}${id}:`))
    )
      useRightPanelStore.getState().removeThread(panel);
  }
}

const NO_PARENT_PANEL = {
  openToolDiff: () => {},
  runShellCommand: () => {},
  keepsDetails: true,
} as const;
const EDITABLE = '[contenteditable="true"], textarea';
const SNAP_PX = 15;
let seq = 0;
// Unique dans l'arbre suffit : l'heure plus un compteur.
const newId = () => `${Date.now().toString(36)}-${(seq += 1).toString(36)}`;

type LeafPane = Extract<Pane, { kind: "leaf" }>;
const titleOf = (shell: { readonly title: string } | null) => shell?.title;

interface Ctx {
  readonly state: PanesState;
  /** La zone qui montre la vue active ; celle de `state.active`, sauf le temps d'y arriver. */
  readonly front: string;
  readonly save: (next: PanesState) => void;
  readonly routeThread: PaneThread | null;
  readonly routeDraft: DraftId | null;
  readonly routeView: ReactNode;
  readonly activate: (leaf: LeafPane, refocus: boolean) => void;
  readonly addGraph: () => void;
  readonly addGlobe: () => void;
  readonly shrinkGlobe: (leaf: LeafPane) => void;
  readonly openInGraph: (from: LeafPane, path: string, line?: number) => void;
  readonly addToChat: (link: string) => void;
  readonly close: (leaf: LeafPane) => void;
  readonly single: boolean;
  readonly mosaic: RefObject<HTMLDivElement | null>;
  /** Une fois, pour la zone dont la saisie reprend le curseur en devenant la vue active (`at` : où). */
  readonly takeRefocus: (leafId: string) => { readonly at: number | null } | null;
  readonly keepCaret: (leaf: LeafPane) => void;
}

export function AtlasPanes(props: {
  routeThread: ScopedThreadRef | null;
  routeDraft: DraftId | null;
  /** [Atlas] A35 : le dossier du graphe, quand l'adresse est celle d'un graphe. */
  routeGraph: string | null;
  /** [Atlas] A36 : l'adresse est celle du globe. */
  routeGlobe: boolean;
  children: ReactNode;
}) {
  const navigate = useNavigate();
  const [text, setText] = useLocalStorage<string, string>("atlas:panes", "", TEXT);
  const [topBar, setTopBar] = useState<HTMLDivElement | null>(null);
  const mosaic = useRef<HTMLDivElement>(null);
  const refocus = useRef<{ readonly id: string; readonly at: number | null } | null>(null);
  // [Atlas] A35 : où l'on écrivait en quittant une saisie. Sa vue est remplacée quand le graphe prend la main.
  const caret = useRef<{ key: string | null; value: string; at: number } | null>(null);
  const lastRoute = useRef<string | null | undefined>(undefined);
  /** La zone qu'on vient de quitter par un clic, tant que l'adresse est encore la sienne. */
  const [left, setLeft] = useState<string | null>(null);
  const { routeThread, routeDraft, routeGraph, routeGlobe } = props;
  const state = parsePanes(text, routeThread);
  const save = (next: PanesState) => setText(JSON.stringify(withRecent(state, next)));
  const active = leaves(state.root).find((leaf) => leaf.id === state.active)!;
  const route: PaneContent = {
    thread: routeThread,
    ...(routeDraft !== null && { draft: routeDraft }),
    ...(routeGraph !== null && { graph: routeGraph }),
    ...(routeGlobe && { globe: true }),
  };
  const routeKey = contentKey(route);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- la zone active suit la session ouverte par l'adresse (clic dans la barre latérale)
  useEffect(() => {
    // Seulement quand l'adresse change : entre le clic sur une zone et l'arrivée de son adresse,
    // l'ancienne adresse ne doit pas écraser la session de la zone qu'on vient d'activer.
    const changed = lastRoute.current !== routeKey;
    lastRoute.current = routeKey;
    const shown = contentKey(active);
    // [Atlas] A36 : le globe quitte la barre des sessions pour sa zone, à côté de ce qui est ouvert.
    const wasInSidebar = changed && routeGlobe && useGlobeOptions.getState().isInSidebar;
    if (wasInSidebar) useGlobeOptions.setState({ isInSidebar: false });
    if (routeKey === null || !(changed || shown === null) || shown === routeKey) return;
    // [Atlas] A36 : un seul globe ; déjà à l'écran, il reprend la main.
    const globe = routeGlobe && leaves(state.root).find((leaf) => leaf.globe);
    if (globe) save({ ...state, active: globe.id });
    else if (wasInSidebar && shown !== null)
      save(addRight(state, { globe: true }, { split: newId(), leaf: newId() }));
    else save(setLeaf(state, active.id, route));
  });

  // Après l'effet, pas avant : le compilateur de React referait sinon `state`, et toutes les zones, à chaque rendu.
  const front = frontPane(state, left, routeKey);
  if (left !== null && contentKey(active) === routeKey) setLeft(null);

  // [Atlas] A35 : un graphe s'ouvre sur le dossier de la dernière session, sinon sur le dernier montré
  const folderToOpen = useFolderToOpen();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- retient ce que l'adresse a montré en dernier, pour quand elle montrera autre chose
  useEffect(() => {
    if (routeThread !== null || routeDraft !== null)
      useGraphStore.setState({ lastSession: { thread: routeThread, draft: routeDraft } });
    else if (routeGraph) useGraphStore.setState({ lastFolder: routeGraph });
  }, [routeThread, routeDraft, routeGraph]);

  const open = (leaf: PaneContent | undefined) => {
    if (leaf?.globe) {
      void navigate({ to: "/globe" });
      return;
    }
    if (leaf?.graph !== undefined) {
      void navigate({ to: "/graph", search: { folder: leaf.graph } });
      return;
    }
    if (leaf?.draft !== undefined) {
      void navigate({ to: "/draft/$draftId", params: { draftId: DraftId.make(leaf.draft) } });
      return;
    }
    const thread = leaf?.thread ?? null;
    if (thread === null) return;
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams({
        environmentId: thread.environmentId as EnvironmentId,
        threadId: thread.threadId as ThreadId,
      }),
    });
  };
  const activate = (leaf: LeafPane, focus: boolean, at: number | null = null) => {
    if (leaf.id === state.active) return;
    refocus.current = focus ? { id: leaf.id, at } : null;
    setLeft(state.active);
    save({ ...state, active: leaf.id });
    open(leaf);
  };
  const openGraph = () => {
    const folder = active.graph ?? folderToOpen;
    save(addRight(state, { graph: folder }, { split: newId(), leaf: newId() }));
    void navigate({ to: "/graph", search: { folder } });
  };
  const openGlobe = () => {
    if (!leaves(state.root).some((leaf) => leaf.globe))
      save(addRight(state, { globe: true }, { split: newId(), leaf: newId() }));
    void navigate({ to: "/globe" });
  };
  const shrinkGlobe = (leaf: LeafPane) => {
    useGlobeOptions.setState({ isInSidebar: true });
    const next = closePane(state, leaf.id);
    save(next);
    const beside = leaves(next.root).find(({ id }) => id === next.active);
    if (beside && !beside.globe && contentKey(beside) !== null) return open(beside);
    // Il était seul, ou à côté d'une zone vide : la dernière session prend la place.
    const { thread, draft } = useGraphStore.getState().lastSession;
    if (thread === null && draft === null) void navigate({ to: "/" });
    else open({ thread, ...(draft !== null && { draft }) });
  };
  // La session d'où l'on clique garde la main : on lit le fichier à côté sans la quitter.
  const openInGraph: Ctx["openInGraph"] = (from, path, line) => {
    const environmentId = readPrimaryEnvironmentId();
    if (environmentId === null) return;
    const projects = readProjects().map((project) => project.workspaceRoot);
    const graphs = leaves(state.root).filter((leaf) => leaf.graph !== undefined);
    const holds = (folder: string | undefined) =>
      folder !== undefined && folder !== "" && pathInside(folder, path) !== null;
    const shown = graphs.find((leaf) => holds(leaf.graph)) ?? graphs[0];
    const folder =
      shown?.graph && holds(shown.graph) ? shown.graph : folderToShow(path, folderToOpen, projects);
    const id = shown?.id ?? newId();
    const { root } =
      shown === undefined
        ? addRight(state, { graph: folder }, { split: newId(), leaf: id })
        : setLeaf(state, id, { thread: null, graph: folder });
    save({ root, active: from.id, recent: [from.id, id] });
    const pane = { id, folder };
    const panelRef = graphPanelRef(environmentId, id, topFolder(folder, projects));
    setGraphCamera(pane, null);
    openInGraphPanel(panelRef, pane, path, line);
  };
  const composer = useComposerHandleContext();
  // La dernière session utilisée si elle est à l'écran, sinon une autre à l'écran, sinon la dernière quand même.
  const addToChat = (link: string) => {
    const { thread, draft } = useGraphStore.getState().lastSession;
    const lastKey = contentKey({ thread, ...(draft !== null && { draft }) });
    const sessions = leaves(state.root).filter((leaf) => leaf.thread ?? leaf.draft);
    const shown = sessions.find((leaf) => contentKey(leaf) === lastKey) ?? sessions[0];
    if (shown && shown.id === state.active) {
      if (!composer?.current?.insertTextAtCaret(`${link} `))
        toastManager.add({
          type: "error",
          title: "The chat isn't ready to accept input right now",
        });
      return;
    }
    const target = shown
      ? shown.draft === undefined
        ? (shown.thread as ScopedThreadRef)
        : DraftId.make(shown.draft)
      : (draft ?? thread);
    if (target === null) {
      toastManager.add({ type: "error", title: "Open a session first" });
      return;
    }
    const drafts = useComposerDraftStore.getState();
    const prompt = drafts.getComposerDraft(target)?.prompt ?? "";
    const key = shown ? contentKey(shown) : lastKey;
    const kept = caret.current;
    const next = insertAt(
      prompt,
      kept?.key === key && kept.value === prompt ? kept.at : prompt.length,
      `${link} `,
    );
    drafts.setPrompt(target, next.value);
    caret.current = { key, ...next };
    if (shown) activate(shown, true, collapseExpandedComposerCursor(next.value, next.at));
    else toastManager.add({ type: "success", title: "Added to your last session" });
  };
  const close = (leaf: LeafPane) => {
    const next = closePane(state, leaf.id);
    save(next);
    if (leaf.id === state.active) open(leaves(next.root).find(({ id }) => id === next.active));
  };

  const single = state.root.kind === "leaf";
  const ctx: Ctx = {
    state,
    front,
    save,
    routeThread,
    routeDraft,
    routeView: props.children,
    activate,
    addGraph: openGraph,
    addGlobe: openGlobe,
    shrinkGlobe,
    openInGraph,
    addToChat,
    close,
    single,
    mosaic,
    takeRefocus: (leafId) => {
      const asked = refocus.current;
      if (asked?.id !== leafId) return null;
      refocus.current = null;
      return asked;
    },
    keepCaret: (leaf) => {
      const snapshot = composer?.current?.readSnapshot();
      if (snapshot)
        caret.current = {
          key: contentKey(leaf),
          value: snapshot.value,
          at: snapshot.expandedCursor,
        };
    },
  };
  return (
    <div data-atlas="A23" className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col">
      {/* Barre du haut commune : reçoit l'en-tête de la session active. La marge de droite laisse la
          place aux boutons fixes de la fenêtre quand le panneau de droite est ouvert. */}
      {single ? null : (
        <div
          ref={setTopBar}
          data-atlas-topbar
          // oxlint-disable-next-line shadcn/no-arbitrary-values -- la largeur des boutons fixes de la fenêtre, après les boutons natifs : les deux groupes se suivent
          className="drag-region h-[var(--workspace-topbar-height)] shrink-0 border-b border-border/60 bg-background has-[header>.absolute[data-workspace-titlebar-controls]]:pr-[calc(var(--workspace-controls-right)+85px)]"
        />
      )}
      <TopBarContext value={single ? undefined : topBar}>
        <div
          ref={mosaic}
          // Côte à côte, les barres de défilement de T3 (6 px) sont trop fines pour se prendre près d'une frontière.
          style={single ? undefined : ({ "--app-scrollbar-width": "12px" } as React.CSSProperties)}
          className="relative flex min-h-0 min-w-0 flex-1 flex-col"
        >
          <PaneNode pane={state.root} ctx={ctx} />
          {/* Un angle qu'on peut tirer : quatre coins tournés vers le croisement. */}
          <svg
            data-atlas-corner
            aria-hidden
            viewBox="0 0 28 28"
            className="pointer-events-none absolute z-20 size-7 -translate-x-1/2 -translate-y-1/2 text-primary"
            style={{ display: "none" }}
          >
            <path
              d="M11 4V11H4M17 4V11H24M11 24V17H4M17 24V17H24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            />
          </svg>
        </div>
      </TopBarContext>
    </div>
  );
}

function PaneNode({ pane, ctx }: { pane: Pane; ctx: Ctx }) {
  if (pane.kind === "leaf") return <Leaf leaf={pane} ctx={ctx} />;
  const row = pane.dir === "row";
  // À un angle (là où une séparation de l'autre sens rejoint celle-ci), on tire les deux à la fois.
  const cornerAt = (event: React.PointerEvent<HTMLDivElement>) => {
    const box = ctx.mosaic.current?.getBoundingClientRect();
    if (box === undefined) return undefined;
    return crossingSeparator(
      ctx.state,
      pane.id,
      { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height },
      { x: SNAP_PX / box.width, y: SNAP_PX / box.height },
    );
  };
  const markCorner = (handle: HTMLElement, cross: string | undefined) => {
    const root = ctx.mosaic.current;
    const mark = root?.querySelector<SVGSVGElement>("[data-atlas-corner]");
    if (root === null || mark == null) return;
    const other = cross === undefined ? null : root.querySelector(`[data-atlas-sep="${cross}"]`);
    handle.toggleAttribute("data-corner", other !== null);
    if (other === null) {
      mark.style.display = "none";
      return;
    }
    const [v, h] = row ? [handle, other] : [other, handle];
    const box = root.getBoundingClientRect();
    const vb = (v.firstElementChild ?? v).getBoundingClientRect();
    const hb = (h.firstElementChild ?? h).getBoundingClientRect();
    mark.style.left = `${vb.left + vb.width / 2 - box.left}px`;
    mark.style.top = `${hb.top + hb.height / 2 - box.top}px`;
    mark.style.display = "";
  };
  // Pendant le glissement, on bouge les séparations directement ; l'état n'est gardé qu'au relâché.
  const drag = (event: React.PointerEvent<HTMLDivElement>) => {
    const handle = event.currentTarget;
    const root = ctx.mosaic.current;
    if (root === null) return;
    // Sans ça, le glissement sélectionne le texte des sessions.
    event.preventDefault();
    handle.setPointerCapture(event.pointerId);
    const box = root.getBoundingClientRect();
    const corner = cornerAt(event);
    let ratios: ReturnType<typeof dragSeparator> = [];
    let base = ctx.state;
    let last: PointerEvent = event.nativeEvent;
    const follow = (e: PointerEvent, isEven: boolean) => {
      const x = (e.clientX - box.left) / box.width;
      const y = (e.clientY - box.top) / box.height;
      const pull = (id: string, alongX: boolean) =>
        dragSeparator(base, id, alongX ? x : y, {
          alone: e.altKey,
          snap: SNAP_PX / (alongX ? box.width : box.height),
        });
      // Maj : tout à parts égales, immobile tant qu'elle est tenue ; lâchée, on repart de là.
      if (isEven) base = setRatios(base, equalRatios(base.root));
      ratios = isEven
        ? equalRatios(base.root)
        : [...pull(pane.id, row), ...(corner === undefined ? [] : pull(corner, !row))];
      for (const { id, ratio } of ratios) {
        const first = root.querySelector<HTMLElement>(`[data-atlas-split="${id}"]`);
        if (first) first.style.flexBasis = `${ratio * 100}%`;
      }
      markCorner(handle, corner);
    };
    const move = (e: PointerEvent) => {
      last = e;
      follow(e, e.shiftKey);
    };
    // Maj agit tout de suite, sans attendre que la souris bouge.
    const shift = (e: KeyboardEvent) => {
      if (e.key === "Shift" && !e.repeat) follow(last, e.type === "keydown");
    };
    const up = () => {
      window.removeEventListener("keydown", shift, true);
      window.removeEventListener("keyup", shift, true);
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
      markCorner(handle, undefined);
      if (ratios.length > 0) ctx.save(setRatios(ctx.state, ratios));
    };
    window.addEventListener("keydown", shift, true);
    window.addEventListener("keyup", shift, true);
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  };
  return (
    <div className={cn("flex h-full min-h-0 w-full min-w-0", row ? "flex-row" : "flex-col")}>
      <div
        data-atlas-split={pane.id}
        className="min-h-0 min-w-0 flex-none overflow-hidden"
        style={{ flexBasis: `${pane.ratio * 100}%` }}
      >
        <PaneNode pane={pane.a} ctx={ctx} />
      </div>
      {/* Zone de prise large (2 unités), toute après le trait d'un pixel : avant lui, la barre de défilement. */}
      <div
        role="separator"
        data-atlas-sep={pane.id}
        aria-orientation={row ? "vertical" : "horizontal"}
        onPointerDown={drag}
        onPointerMove={(event) => {
          if (event.buttons !== 0) return;
          const cross = cornerAt(event);
          event.currentTarget.style.cursor = cross === undefined ? "" : "move";
          markCorner(event.currentTarget, cross);
        }}
        onPointerLeave={(event) => {
          if (event.buttons === 0) markCorner(event.currentTarget, undefined);
        }}
        className={cn(
          "group/sep z-10 flex shrink-0 touch-none items-start justify-start select-none",
          row ? "-mr-2 w-2 cursor-col-resize" : "-mb-2 h-2 cursor-row-resize",
        )}
      >
        <div
          className={cn(
            "bg-border/70 group-hover/sep:bg-primary/50 group-data-corner/sep:bg-border/70!",
            row ? "h-full w-px" : "h-px w-full",
          )}
        />
      </div>
      <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
        <PaneNode pane={pane.b} ctx={ctx} />
      </div>
    </div>
  );
}

/** La vue entière d'une session, avec ses panneaux, comme `ThreadRouteView` la donnerait ; null : pas pour cette zone. */
function useKeptSession({ thread, draft }: LeafPane, isFront: boolean) {
  const draftId = draft === undefined ? null : DraftId.make(draft);
  const unsent = useComposerDraftStore((store) =>
    draftId === null ? null : store.getDraftSession(draftId),
  );
  const sent = useComposerDraftStore((store) =>
    draftId === null ? null : store.getPromotedDraftRedirect(draftId),
  );
  if (!isFront) return null;
  if (draftId !== null && unsent)
    return (
      <ChatView
        key={draftId}
        draftId={draftId}
        environmentId={unsent.environmentId}
        threadId={unsent.threadId}
        routeKind="draft"
        forceExpandedMobileComposer
      />
    );
  const shown = thread ?? sent;
  if (shown === null) return null;
  return (
    <ChatView
      key={draftId ?? undefined}
      environmentId={shown.environmentId as EnvironmentId}
      threadId={shown.threadId as ThreadId}
      routeKind="server"
    />
  );
}

function Leaf({ leaf, ctx }: { leaf: LeafPane; ctx: Ctx }) {
  const body = useRef<HTMLDivElement>(null);
  const composer = useComposerHandleContext();
  // Le titre seul : le reste de la session change plusieurs fois par seconde pendant une réponse.
  const title = useQuietThreadShellSelector(leaf.thread as ScopedThreadRef | null, titleOf);
  const isBackground = use(BackgroundThreadContext);
  const isFront = isFrontLeaf({ ...ctx.state, active: ctx.front }, leaf);
  const isActive = leaf.id === ctx.front;
  const { routeThread, routeDraft } = ctx;
  const showsRoute =
    isActive && (routeThread === null ? routeDraft !== null : sameThread(leaf.thread, routeThread));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- le clic dans la saisie d'une zone remplace sa vue : on rend le curseur à la nouvelle saisie
  useEffect(() => {
    if (!showsRoute) return;
    const asked = ctx.takeRefocus(leaf.id);
    if (asked === null) return;
    const { at } = asked;
    // Une image plus tard : T3 vient de demander le curseur à la fin pour l'image suivante.
    if (at !== null) requestAnimationFrame(() => composer?.current?.focusAt(at));
    else body.current?.querySelector<HTMLElement>(EDITABLE)?.focus();
  });
  // Dans une zone étroite, écrire fait glisser toute la conversation de côté.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- remet au bord la conversation d'une zone qu'on quitte
  useLayoutEffect(() => {
    if (!isActive) body.current?.querySelector("[data-chat-column]")?.scrollTo({ left: 0 });
  }, [isActive]);
  const split = (dir: "row" | "col") =>
    ctx.save(splitPane(ctx.state, leaf.id, dir, { split: newId(), leaf: newId() }));
  // [Atlas] A36 : devant d'autres gens (mode normal), la zone du globe a l'air vide.
  const showsGlobe = !useAtlasNormalMode() && leaf.globe === true;
  const kept = useKeptSession(leaf, isFront);
  let content: ReactNode;
  if (leaf.graph !== undefined) {
    content = (
      <Suspense fallback={null}>
        <AtlasGraphPane id={leaf.id} folder={leaf.graph} active={isActive} front={isFront} />
      </Suspense>
    );
  } else if (showsGlobe) {
    content = (
      <Suspense fallback={null}>
        <AtlasGlobePane active={isActive} />
      </Suspense>
    );
  } else if (!leaf.globe && (showsRoute || kept !== null)) {
    // La même place dans l'arbre dans les deux cas : la session n'est pas refaite quand un graphe prend la main.
    content = (
      <BackgroundThreadContext value={isBackground || !showsRoute}>
        <ComposerHandleContext value={showsRoute ? composer : null}>
          {showsRoute ? ctx.routeView : kept}
        </ComposerHandleContext>
      </BackgroundThreadContext>
    );
  } else if (leaf.thread !== null) {
    content = (
      <BackgroundThreadContext value>
        <ComposerHandleContext value={null}>
          {/* Sans clé, à la même place que la vue active : une zone qui prend ou perd la main garde sa session telle
              quelle. Avec une clé, chaque clic d'une zone à l'autre en refaisait deux, un quart de seconde. */}
          <ChatView
            environmentId={leaf.thread.environmentId as EnvironmentId}
            threadId={leaf.thread.threadId as ThreadId}
            routeKind="server"
            // Chaque zone est son propre hôte (T3 0.1.12 demande le fil qui porte le panneau).
            embedded={{
              ...NO_PARENT_PANEL,
              hostRef: {
                environmentId: leaf.thread.environmentId as EnvironmentId,
                threadId: leaf.thread.threadId as ThreadId,
              },
            }}
          />
        </ComposerHandleContext>
      </BackgroundThreadContext>
    );
  } else {
    content = (
      <div className="flex h-full w-full items-center justify-center text-xs text-muted-foreground">
        {isActive
          ? "Open a session from the sidebar"
          : leaf.draft === undefined
            ? "Empty area: click, then pick a session"
            : "New session: click to write"}
      </div>
    );
  }
  return (
    <section
      aria-label={isActive ? "Active area" : "Area"}
      className="relative flex h-full min-h-0 w-full min-w-0 flex-col"
    >
      {/* Plusieurs zones : un bandeau fin avec le titre de la session, croix = fermer. */}
      {ctx.single ? null : (
        <div className="flex h-6 shrink-0 items-center gap-0.5 border-b border-border/60 px-1.5">
          <button
            type="button"
            aria-label="Make this the active area"
            onClick={() => ctx.activate(leaf, false)}
            className={cn(
              "h-full min-w-0 flex-1 cursor-default truncate text-left text-2xs",
              isActive ? "text-foreground" : "text-muted-foreground",
            )}
          >
            {leaf.graph !== undefined
              ? `Graph / ${folderName(leaf.graph)}`
              : showsGlobe
                ? "Globe"
                : leaf.draft !== undefined
                  ? "New session"
                  : title}
          </button>
          <button
            type="button"
            aria-label="Close area"
            onClick={() => ctx.close(leaf)}
            className="inline-flex size-5 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <XIcon className="size-3" />
          </button>
        </div>
      )}
      {/* Un clic n'importe où dans la zone la rend active (la dernière cliquée a la main). */}
      <div
        ref={body}
        className={cn(
          "relative flex min-h-0 flex-1 flex-col",
          // Les boutons d'un panneau ouvert sont fixés en haut de la fenêtre : la zone active y a les siens.
          !isActive && "[&_.fixed[data-workspace-titlebar-controls]]:hidden",
        )}
        onBlur={(event) => {
          if (showsRoute && event.target.closest(EDITABLE) !== null) ctx.keepCaret(leaf);
        }}
        onClickCapture={(event) =>
          ctx.activate(leaf, (event.target as HTMLElement).closest(EDITABLE) !== null)
        }
      >
        <PaneActionsContext
          value={{
            isActive,
            split,
            addGraph: ctx.addGraph,
            addGlobe: ctx.addGlobe,
            shrinkGlobe: () => ctx.shrinkGlobe(leaf),
            openInGraph: (path, line) => ctx.openInGraph(leaf, path, line),
            addToChat: ctx.addToChat,
          }}
        >
          {content}
        </PaneActionsContext>
      </div>
    </section>
  );
}
