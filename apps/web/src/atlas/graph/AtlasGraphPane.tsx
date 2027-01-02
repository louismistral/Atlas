// [Atlas] A35 : la zone du graphe. Un dossier en arbre radial, trié par famille et par extension ; un fichier
// cliqué s'ouvre et s'édite dans son panneau latéral, comme dans une session.
import { useAtomValue } from "@effect/atom-react";
import {
  scopedProjectKey,
  scopedThreadKey,
  scopeProjectRef,
} from "@t3tools/client-runtime/environment";
import { graphMother } from "@t3tools/contracts/atlas";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { type ScopedThreadRef } from "@t3tools/contracts/environment";
import { serializeComposerFileLink } from "@t3tools/shared/composerTrigger";
import { useNavigate } from "@tanstack/react-router";
import * as Atom from "effect/reactivity/Atom";
import { ArrowLeftIcon, ArrowRightIcon, PlusIcon, WaypointsIcon } from "lucide-react";
import {
  type CSSProperties,
  lazy,
  type ReactNode,
  Suspense,
  use,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";

import { PanelLayoutControls } from "../../components/chat/PanelLayoutControls";
import FilePreviewPanel from "../../components/files/FilePreviewPanel";
import { FileSurfaceAction } from "../../components/files/fileSurfaceChrome";
import { RightPanelTabs } from "../../components/RightPanelTabs";
import { Button } from "../../components/ui/button";
import { SharedTooltipTrigger } from "../../components/ui/shared-tooltip";
import { Spinner } from "../../components/ui/spinner";
import { toastManager } from "../../components/ui/toast";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
} from "../../components/WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../../components/WorkspacePageHeader";
import { DraftId } from "../../composerDraftStore";
import { isElectron } from "../../env";
import {
  LAST_USED_PROJECT_STORAGE_KEY,
  lastUsedProjectKeySchema,
} from "../../hooks/useHandleNewThread";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { resolveShortcutCommand, shortcutLabelForCommand } from "../../keybindings";
import { readLocalApi } from "../../localApi";
import {
  type RightPanelSurface,
  selectThreadRightPanelState,
  useRightPanelStore,
} from "../../rightPanelStore";
import { useProjects } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { primaryServerKeybindingsAtom, serverEnvironment } from "../../state/server";
import { environmentThreadDetails } from "../../state/threads";
import {
  AtlasPaneButtons,
  InTopBar,
  PaneActionsContext,
  TopBarContext,
} from "../panes/paneActions";
import {
  childFolder,
  fullPath,
  type GraphNode,
  isElsewhere,
  parentFolder,
  pathInside,
  topFolder,
} from "./graph";
import { AgeScale } from "./colors";
import { FoldersCanvas } from "./FoldersCanvas";
import { GraphFolders } from "./GraphFolders";
import { GraphIsland } from "./GraphIsland";
import {
  folderName,
  followGraph,
  GRAPH_PANEL,
  graphPanelRef,
  type GraphPane,
  holdGraph,
  loadGraph,
  moveInGraphTrail,
  newGraphTab,
  openGraphFile,
  openInGraphPanel,
  refreshGraph,
  updateGraphView,
  useGraphRead,
  useGraphStore,
  useGraphTrail,
  useGraphView,
  usesDates,
  visitInGraphPanel,
} from "./graphStore";
import { LinksCanvas } from "./LinksCanvas";
import { isFolderLook } from "./looks/looks";
import { ThreadGraph, useThreadEntries } from "./ThreadGraph";
import { useGraphTimes } from "./time";
import { TimeRuler } from "./TimeRuler";

const LookCanvas = lazy(() => import("./looks/LookCanvas"));

const NO_ENVIRONMENT = EnvironmentId.make("none");
const NO_MUTATION = Atom.make<string | null>(null);
/** À part : le compilateur de React garde la liste d'un rendu à l'autre, et le graphe ne se refait pas. */
const useProjectRoots = () => useProjects().map((project) => project.workspaceRoot);
const nothing = () => undefined;
/** Au-delà, un grand dossier s'ouvre sur son attente. */
const LONGEST_WAIT_MS = 600;

/** Un graphe dans une zone de la fenêtre : mêmes boutons et même panneau latéral qu'une session. */
export default function AtlasGraphPane(
  props: GraphPane & {
    /** La zone a le focus : elle montre l'en-tête. */
    readonly active: boolean;
    /** Le dernier graphe utilisé : lui seul garde son panneau latéral ouvert. */
    readonly front: boolean;
  },
) {
  const { id, folder, active, front } = props;
  const environmentId = usePrimaryEnvironmentId();
  const single = use(TopBarContext) === undefined;
  const { thread, draft } = useGraphStore((state) => state.lastSession);
  const mutationId = useAtomValue(
    thread === null ? NO_MUTATION : environmentThreadDetails.workspaceMutationIdAtom(thread),
  );
  // Le panneau latéral de T3, avec ses onglets. Ses fichiers partent du plus haut dossier : ils restent ouverts
  // quand le centre du graphe change.
  const projects = useProjectRoots();
  const top = topFolder(folder, projects);
  const panelRef = graphPanelRef(environmentId ?? NO_ENVIRONMENT, id, top);
  const panel = useRightPanelStore((state) =>
    selectThreadRightPanelState(state.byThreadKey, panelRef),
  );
  const shown =
    panel.isOpen && front
      ? (panel.surfaces.find((surface) => surface.id === panel.activeSurfaceId) ?? null)
      : null;
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const hasFiles = panel.surfaces.length > 0;
  const togglePanel = () => useRightPanelStore.getState().toggleVisibility(panelRef);
  const panelToggle = (
    <PanelLayoutControls
      showTerminalControl={false}
      showThreadPanelControl={false}
      terminalAvailable={false}
      terminalOpen={false}
      terminalShortcutLabel={null}
      threadPanelOpen={false}
      threadPanelPresentation="inline"
      threadPanelShortcutLabel={null}
      onToggleTerminal={nothing}
      onToggleThreadPanel={nothing}
      rightPanelAvailable={hasFiles}
      rightPanelOpen={shown !== null}
      rightPanelShortcutLabel={shortcutLabelForCommand(keybindings, "rightPanel.toggle")}
      rightPanelUnavailableLabel="Open a file first"
      onToggleRightPanel={togglePanel}
    />
  );
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.repeat || !hasFiles) return;
    const command = resolveShortcutCommand(event, keybindings, {
      context: { ...shortcutContext(), rightPanelOpen: shown !== null },
    });
    if (command !== "rightPanel.toggle" && command !== "rightPanel.new") return;
    event.preventDefault();
    if (command === "rightPanel.new") newGraphTab(panelRef, { id, folder }, top);
    else togglePanel();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- écoute le raccourci du panneau latéral, comme une session quand elle a le focus
  useEffect(() => {
    if (!active) return;
    const listen = (event: KeyboardEvent) => onKeyDown(event);
    document.addEventListener("keydown", listen);
    return () => document.removeEventListener("keydown", listen);
  }, [active]);
  useNewSessionsIn(active ? folder : null);
  const center = useFolderReady(folder);

  return (
    <div
      data-atlas="A35"
      className="flex min-h-0 min-w-0 flex-1"
      // Sous la barre du haut commune, le panneau latéral n'est plus à côté des boutons de la fenêtre.
      style={single ? undefined : ({ "--workspace-native-controls-inset": "0px" } as CSSProperties)}
    >
      <section
        aria-label="Graph"
        className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background"
      >
        {active ? (
          <InTopBar>
            <WorkspacePageHeader
              electron={isElectron}
              reserveNativeControls={isElectron && !(single && shown !== null)}
            >
              <WorkspaceBreadcrumb ariaLabel="Graph breadcrumb" className="flex-1">
                <WorkspaceBreadcrumbItem className="gap-2">
                  <WaypointsIcon className="size-4" />
                  Graph
                </WorkspaceBreadcrumbItem>
                <WorkspaceBreadcrumbSeparator />
                <WorkspaceBreadcrumbItem current>
                  <SharedTooltipTrigger
                    render={<span className="truncate" />}
                    label={folder || "No folder yet"}
                    side="bottom"
                  >
                    {folderName(folder)}
                  </SharedTooltipTrigger>
                </WorkspaceBreadcrumbItem>
              </WorkspaceBreadcrumb>
              <div
                className="flex items-center gap-1 [-webkit-app-region:no-drag]"
                data-workspace-titlebar-controls
              >
                <AtlasPaneButtons />
                {/* À plusieurs zones, la barre du haut a les boutons de la zone active, comme pour une session. */}
                {single && shown !== null ? null : panelToggle}
              </div>
            </WorkspacePageHeader>
          </InTopBar>
        ) : null}
        {folder === "" || environmentId === null ? (
          <p className="m-auto max-w-xs p-6 text-center text-sm text-muted-foreground">
            The graph shows the folder of a session on this computer. Open a session of a project,
            then come back.
          </p>
        ) : (
          <>
            <ReadFolder root={folder} up={parentFolder(folder, projects)} mutationId={mutationId} />
            <GraphOfFolder
              pane={{ id, folder: center }}
              up={parentFolder(center, projects)}
              top={top}
              panelRef={panelRef}
              panel={panel}
              shown={shown}
              thread={thread?.environmentId === environmentId ? thread : null}
            />
          </>
        )}
      </section>
      {shown === null ? null : (
        <GraphFiles
          key={top}
          pane={{ id, folder }}
          root={top}
          panelRef={panelRef}
          surfaces={panel.surfaces}
          shown={shown}
          panelToggle={single ? panelToggle : null}
          mutationId={mutationId}
          // Passé en texte, l'éditeur de T3 lit aussi les images par leur dossier, sans demander de session.
          composerTarget={DraftId.make(
            draft ?? (thread === null ? GRAPH_PANEL : scopedThreadKey(thread)),
          )}
        />
      )}
    </div>
  );
}

const sameFolder = (a: string, b: string) => pathInside(a, b) === "";

/** Le dossier à montrer : en montant ou en descendant, celui d'avant reste à l'écran jusqu'à ce que le nouveau soit lu. */
function useFolderReady(folder: string) {
  const [shown, setShown] = useState(folder);
  const isRead = useGraphStore((state) => state.reads[folder] !== undefined);
  const isRelated = pathInside(shown, folder) !== null || pathInside(folder, shown) !== null;
  const ready = isRead || !isRelated ? folder : shown;
  if (ready !== shown) setShown(ready);
  return ready;
}

/** Une nouvelle session ouverte depuis un graphe va dans le projet de son dossier. */
function useNewSessionsIn(folder: string | null) {
  const environmentId = usePrimaryEnvironmentId();
  const project = useProjects().find(
    (entry) =>
      folder !== null &&
      entry.environmentId === environmentId &&
      entry.archivedAt == null &&
      sameFolder(entry.workspaceRoot, folder),
  );
  const [, setLastUsed] = useLocalStorage(
    LAST_USED_PROJECT_STORAGE_KEY,
    null,
    lastUsedProjectKeySchema,
  );
  const key = project ? scopedProjectKey(scopeProjectRef(project.environmentId, project.id)) : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- comme `SnapShotCoordinator` pour une session : retient le projet affiché
  useEffect(() => {
    if (key !== null) setLastUsed(key);
  }, [key, setLastUsed]);
}

/** Le temps de s'ouvrir, avant de lire d'avance le dossier du dessus. */
const AHEAD_MS = 2_000;
/** Relit le dossier à l'ouverture, au retour sur la fenêtre, quand un markdown change et après l'agent. */
function ReadFolder(props: {
  readonly root: string;
  readonly up: string | null;
  /** Change à chaque commande ou modification de l'agent. */
  readonly mutationId: string | null;
}) {
  const { root, up, mutationId } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- lit le disque
  useEffect(() => {
    const read = () => loadGraph(root);
    const readIfShown = () => {
      if (!document.hidden) void read();
    };
    const stop = new AbortController();
    const { signal } = stop;
    const release = holdGraph(root);
    void followGraph(root, signal);
    let ahead: ReturnType<typeof setTimeout> | undefined;
    // Le dossier du dessus est lu d'avance : on peut remonter d'un double-clic à l'autre sans attendre.
    void read().then(() => {
      if (up === null || signal.aborted) return;
      ahead = setTimeout(() => {
        if (!useGraphStore.getState().reads[up]) void loadGraph(up);
      }, AHEAD_MS);
    });
    window.addEventListener("focus", read, { signal });
    document.addEventListener("visibilitychange", readIfShown, { signal });
    return () => {
      stop.abort();
      clearTimeout(ahead);
      release();
    };
  }, [root, up]);
  const seen = useRef(mutationId);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- relit le disque après l'agent
  useEffect(() => {
    if (seen.current === mutationId) return;
    seen.current = mutationId;
    void refreshGraph(root);
  }, [mutationId, root]);
  return null;
}

function GraphOfFolder(props: {
  readonly pane: GraphPane;
  /** Le dossier du dessus ; null : on est tout en haut. */
  readonly up: string | null;
  readonly top: string;
  readonly panelRef: ScopedThreadRef;
  readonly panel: unknown;
  readonly shown: RightPanelSurface | null;
  /** La dernière session utilisée, sur ce PC. */
  readonly thread: ScopedThreadRef | null;
}) {
  const { pane, up, top, panelRef, panel, shown, thread } = props;
  const { id, folder: root } = pane;
  const view = useGraphView(pane);
  // Le fichier ou le dossier que montre le panneau latéral, sauf si on l'a désélectionné depuis.
  const opened = shown?.kind === "file" ? shown.relativePath : shown?.kind === "files" ? "" : null;
  const selectedPath = opened === null || view.cleared === panel ? null : fullPath(top, opened);
  const selected = selectedPath && (pathInside(root, selectedPath) ?? selectedPath);
  const { scan, failed } = useGraphRead(root);
  const actions = use(PaneActionsContext);
  const navigate = useNavigate();
  const isTimed = useGraphTimes((times) => times[id] !== undefined);
  const isThread = view.mode === "thread" && !view.look;
  const entries = useThreadEntries(isThread ? thread : null);
  const lacksDates = scan?.isDated === false && (isTimed || usesDates(view));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- relit le dossier avec l'âge des fichiers, quand le graphe commence à s'en servir
  useEffect(() => {
    if (lacksDates) void loadGraph(root);
  }, [lacksDates, root]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- à l'ouverture, le graphe prend sa propre vue au lieu de suivre un autre graphe du même dossier
  useEffect(() => updateGraphView({ id, folder: root }), [id, root]);

  const select = (node: GraphNode | null) => {
    if (node === null) {
      updateGraphView(pane, { cleared: panel });
      return;
    }
    if (node.url !== undefined) {
      const failed = () =>
        toastManager.add({ type: "error", title: `Unable to open ${node.name}` });
      void readLocalApi()?.shell.openExternal(node.url).catch(failed);
      return;
    }
    openInGraphPanel(panelRef, pane, fullPath(root, node.path));
  };
  // Le graphe reste à l'écran pendant la lecture, puis ses fichiers glissent vers l'autre dossier.
  const goTo = (folder: string) =>
    void Promise.race([
      useGraphStore.getState().reads[folder]?.scan ? null : loadGraph(folder),
      new Promise((resolve) => setTimeout(resolve, LONGEST_WAIT_MS)),
    ]).then(() => navigate({ to: "/graph", search: { folder } }));
  const center = (path: string) => {
    const folder = path ? childFolder(root, path) : up;
    if (folder !== null) goTo(folder);
  };
  const openOutside = (path: string) =>
    void openGraphFile(fullPath(root, path)).then((done) => {
      if (!done) toastManager.add({ type: "error", title: `Unable to open ${path}` });
    });

  const canvas = {
    pane,
    selected,
    onSelect: select,
    onOpenOutside: openOutside,
    onCenter: center,
    onAddToChat: ({ url, name, path }: Pick<GraphNode, "url" | "name" | "path">) =>
      actions?.addToChat(
        url === undefined
          ? serializeComposerFileLink(fullPath(root, path))
          : `[${name.replace(/[[\]]/g, "")}](${url})`,
      ),
  };

  if (!scan)
    return (
      <div className="m-auto flex flex-col items-center gap-3 p-6 text-sm text-muted-foreground">
        {failed ? (
          <>
            This folder could not be read.
            <Button size="sm" variant="outline" onClick={() => void loadGraph(root)}>
              Try again
            </Button>
          </>
        ) : (
          <Spinner className="size-4" />
        )}
      </div>
    );

  return (
    <div className="@container flex min-h-0 min-w-0 flex-1 flex-col">
      {isThread ? null : <TimeRuler pane={pane} data={scan} />}
      <div className="relative flex min-h-0 min-w-0 flex-1">
        {view.look && !isFolderLook(view.look) ? (
          <Suspense>
            <LookCanvas id={view.look} data={scan} {...canvas} />
          </Suspense>
        ) : view.mode === "links" ? (
          <LinksCanvas key={root} data={scan} {...canvas} />
        ) : isThread ? (
          <ThreadGraph
            pane={pane}
            thread={thread}
            entries={entries}
            selected={selectedPath}
            onOpen={(path, line) => openInGraphPanel(panelRef, pane, path, line)}
            onAddToChat={canvas.onAddToChat}
          />
        ) : (
          <FoldersCanvas data={scan} {...canvas} />
        )}
        <GraphFolders top={top} center={root} onOpen={goTo} />
        {view.color === "age" && !isThread ? <AgeScale /> : null}
        <GraphIsland pane={pane} scan={scan} failed={failed} entries={isThread ? entries : null} />
      </div>
    </div>
  );
}

const NONE: ReadonlySet<string> = new Set();
const NO_RECORD = {};
const NO_LABELS = new Map<string, string>();
const shortcutContext = () => ({
  terminalFocus: false,
  terminalOpen: false,
  previewFocus: false,
  previewOpen: false,
  modelPickerOpen: false,
  isWeb: !isElectron,
  isDesktop: isElectron,
});

/** Les fichiers ouverts depuis le graphe, dans le même panneau latéral que celui d'une session. */
function GraphFiles(props: {
  readonly pane: GraphPane;
  readonly root: string;
  readonly panelRef: ScopedThreadRef;
  readonly surfaces: ReadonlyArray<RightPanelSurface>;
  readonly shown: RightPanelSurface;
  readonly panelToggle: ReactNode;
  readonly mutationId: string | null;
  readonly composerTarget: DraftId;
}) {
  const { pane, root, panelRef, surfaces, shown } = props;
  const { environmentId } = panelRef;
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const availableEditors =
    useAtomValue(serverEnvironment.configValueAtom(environmentId))?.availableEditors ?? [];
  const [pending, setPending] = useState(NONE);
  const store = useRightPanelStore.getState;
  const trail = useGraphTrail(panelRef);
  // Un fichier de l'autre dossier mère s'ouvre depuis le sien : T3 ne modifie que ce qui est dans `cwd`.
  const mother =
    shown.kind === "file" && isElsewhere(shown.relativePath)
      ? graphMother(shown.relativePath)
      : null;
  const cwd = mother ?? root;
  /** Du chemin que donne le panneau à celui de l'onglet. */
  const tabPath = (path: string) => (mother === null ? path : fullPath(mother, path));
  const path = shown.kind === "file" ? shown.relativePath : shown.kind === "files" ? "" : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- retient ce que montre le panneau de T3, quel que soit le clic qui l'a ouvert
  useEffect(() => {
    if (path !== null) visitInGraphPanel(panelRef, fullPath(root, path));
  }, [panelRef, root, path]);
  const newTabShortcut = shortcutLabelForCommand(keybindings, "rightPanel.new", {
    context: { rightPanelOpen: true, terminalFocus: false },
  });
  const steps = [
    { step: -1, label: "Back", Icon: ArrowLeftIcon },
    { step: 1, label: "Forward", Icon: ArrowRightIcon },
  ] as const;
  return (
    <RightPanelTabs
      mode="inline"
      open
      keybindings={keybindings}
      getShortcutContext={shortcutContext}
      widthStorageKey="atlas:graph-files-width"
      layoutControls={
        <>
          <span className="flex shrink-0 items-center [-webkit-app-region:no-drag]">
            {steps.map(({ step, label, Icon }) => (
              <FileSurfaceAction
                key={step}
                label={label}
                disabled={trail?.paths[trail.at + step] === undefined}
                focusableWhenDisabled
                onPress={() => moveInGraphTrail(panelRef, pane, step)}
              >
                <Icon className="size-3.5" />
              </FileSurfaceAction>
            ))}
          </span>
          {props.panelToggle}
        </>
      }
      afterTabs={
        <SharedTooltipTrigger
          render={
            <Button
              aria-label="New tab"
              className="shrink-0"
              size="icon-xs"
              variant="ghost-muted"
              onClick={() => newGraphTab(panelRef, pane, root)}
            />
          }
          label={newTabShortcut ? `New tab (${newTabShortcut})` : "New tab"}
          side="bottom"
        >
          <PlusIcon className="size-3.5" />
        </SharedTooltipTrigger>
      }
      surfaces={surfaces}
      environmentId={environmentId}
      activeSurfaceId={shown.id}
      pendingSurfaceIds={pending}
      previewSessions={NO_RECORD}
      desktopByTabId={NO_RECORD}
      terminalLabelsById={NO_LABELS}
      onActivate={(surface) => store().activateSurface(panelRef, surface.id)}
      onKeepFile={(path) => store().keepFile(panelRef, path)}
      onCloseSurface={(surface) => store().closeSurface(panelRef, surface.id)}
      onCloseSelectedSurfaces={(closed) =>
        store().closeSurfaces(
          panelRef,
          closed.map(({ id }) => id),
        )
      }
      onCloseOtherSurfaces={(surface) => store().closeOtherSurfaces(panelRef, surface.id)}
      onCloseSurfacesToRight={(surface) => store().closeSurfacesToRight(panelRef, surface.id)}
      onCloseAllSurfaces={() => store().closeAllSurfaces(panelRef)}
      onMoveSurfaces={(ids, targetId) => store().moveSurfaces(panelRef, ids, targetId)}
      onCopyFilePath={(path) => void navigator.clipboard.writeText(`${root}/${path}`)}
      onAddBrowser={nothing}
      onAddBrowserInProfile={nothing}
      onAddTerminal={nothing}
      onAddDiff={nothing}
      onAddFiles={nothing}
      onAddPullRequest={nothing}
      onAddPullRequests={nothing}
      onAddDevice={nothing}
      browserAvailable={false}
      terminalAvailable={false}
      diffAvailable={false}
      filesAvailable={false}
      pullRequestAvailable={false}
      pullRequestsAvailable={false}
      deviceAvailable={false}
    >
      {shown.kind === "file" || shown.kind === "files" ? (
        <FilePreviewPanel
          environmentId={environmentId}
          cwd={cwd}
          projectName={folderName(cwd)}
          projectId={undefined}
          threadRef={panelRef}
          composerDraftTarget={props.composerTarget}
          keybindings={keybindings}
          availableEditors={availableEditors}
          openInShortcutEnabled={false}
          hideExplorer
          relativePath={
            shown.kind === "file"
              ? (pathInside(cwd, shown.relativePath) ?? shown.relativePath)
              : null
          }
          revealLine={shown.kind === "file" ? shown.revealLine : null}
          revealRequestId={shown.kind === "file" ? shown.revealRequestId : 0}
          onOpenFile={(path, tabMode) =>
            store().openFile(panelRef, tabPath(path), undefined, tabMode)
          }
          onNavigateFolder={(path, trail, keepSource) =>
            store().navigateFolder(panelRef, shown.id, tabPath(path), trail, keepSource)
          }
          folderTrail={shown.folderTrail}
          onPendingChange={(path, isPending) =>
            setPending((current) => {
              const id = `file:${tabPath(path)}`;
              if (current.has(id) === isPending) return current;
              return new Set(isPending ? [...current, id] : [...current].filter((e) => e !== id));
            })
          }
          selectedFilePending={pending.has(shown.id)}
          workspaceMutationId={props.mutationId}
        />
      ) : null}
    </RightPanelTabs>
  );
}
