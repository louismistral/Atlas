// [Atlas] A35 : la zone du graphe. Un dossier en arbre radial, trié par famille et par extension ; un fichier
// cliqué s'ouvre et s'édite dans son panneau latéral, comme dans une session.
import { useAtomValue } from "@effect/atom-react";
import {
  scopedProjectKey,
  scopedThreadKey,
  scopeProjectRef,
} from "@t3tools/client-runtime/environment";
import { deriveWorkspaceMutationId } from "@t3tools/client-runtime/state/threads";
import { EnvironmentId, type ScopedThreadRef } from "@t3tools/contracts";
import { serializeComposerFileLink } from "@t3tools/shared/composerTrigger";
import { useNavigate } from "@tanstack/react-router";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  FolderClockIcon,
  FolderGit2Icon,
  MaximizeIcon,
  RefreshCwIcon,
  WaypointsIcon,
} from "lucide-react";
import {
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
  use,
  useEffect,
  useEffectEvent,
  useState,
} from "react";

import { PanelLayoutControls } from "../../components/chat/PanelLayoutControls";
import FilePreviewPanel from "../../components/files/FilePreviewPanel";
import { FileSurfaceAction } from "../../components/files/fileSurfaceChrome";
import { RightPanelTabs } from "../../components/RightPanelTabs";
import { Button } from "../../components/ui/button";
import {
  NumberField,
  NumberFieldGroup,
  NumberFieldInput,
  NumberFieldPrimitive,
} from "../../components/ui/number-field";
import { SharedTooltipTrigger } from "../../components/ui/shared-tooltip";
import { Spinner } from "../../components/ui/spinner";
import { toastManager } from "../../components/ui/toast";
import { Toggle } from "../../components/ui/toggle";
import { ToggleGroup, ToggleGroupItem } from "../../components/ui/toggle-group";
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
import { cn } from "../../lib/utils";
import { readLocalApi } from "../../localApi";
import {
  type RightPanelSurface,
  selectThreadRightPanelState,
  useRightPanelStore,
} from "../../rightPanelStore";
import {
  useProjects,
  useQuietThreadVisibleTurnItems,
  useThreadCheckpointSummaries,
} from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { primaryServerKeybindingsAtom, serverEnvironment } from "../../state/server";
import {
  AtlasPaneButtons,
  InTopBar,
  PaneActionsContext,
  TopBarContext,
} from "../panes/paneActions";
import {
  GRAPH_DIVISIONS,
  GRAPH_FAMILIES,
  GRAPH_PLACES,
  type GraphFamily,
  type GraphPlace,
} from "./families";
import {
  buildGraph,
  childFolder,
  filterCounts,
  fullPath,
  type GraphFilters,
  type GraphNode,
  isExtensionOn,
  parentFolder,
  pathInside,
  soloFilter,
  topFolder,
} from "./graph";
import { GraphCanvas } from "./GraphCanvas";
import { GraphFolders } from "./GraphFolders";
import {
  expandedInside,
  folderName,
  followGraph,
  GRAPH_PANEL,
  graphPanelRef,
  type GraphPane,
  loadGraph,
  moveInGraphTrail,
  openGraphFile,
  openInGraphPanel,
  setGraphCamera,
  setGraphFilters,
  updateGraphView,
  useGraphRead,
  useGraphStore,
  useGraphTrail,
  useGraphView,
  useLastSessionFolder,
  visitInGraphPanel,
} from "./graphStore";
import { folderEdges } from "./links";
import { LinksCanvas, NothingHere } from "./LinksCanvas";
import type { GraphForces } from "./simulation";

const NO_ENVIRONMENT = EnvironmentId.make("none");
const DEPTHS = [
  { value: 1, label: "1" },
  { value: 2, label: "2" },
  { value: 3, label: "3" },
  { value: 4, label: "4" },
  { value: 99, label: "All" },
];

const DIRECTIONS = [
  {
    value: "links",
    label: "Links",
    hint: "Everything you reach from the center by following links",
  },
  { value: "backlinks", label: "Backlinks", hint: "Everything that leads to the center" },
  { value: "both", label: "Both", hint: "Every link" },
] as const;
/** Les mêmes réglages qu'Obsidian, avec les mêmes bornes. */
const FORCES: ReadonlyArray<{
  id: keyof GraphForces;
  label: string;
  min: number;
  max: number;
  step: number;
}> = [
  { id: "center", label: "Center force", min: 0, max: 1, step: 0.05 },
  { id: "repel", label: "Repel force", min: 0, max: 20, step: 1 },
  { id: "link", label: "Link force", min: 0, max: 1, step: 0.05 },
  { id: "distance", label: "Link distance", min: 30, max: 500, step: 10 },
];

// Trois teintes au plus restent distinctes pour tout le monde ; le reste se distingue par sa forme.
const SWATCHES: Record<GraphFamily, string> = {
  notes: "rounded-full bg-[#257de0] dark:bg-[#338ced]",
  documents: "rounded-full border-[1.5px] border-[#257de0] dark:border-[#338ced]",
  design: "rounded-full bg-[#f47230] dark:bg-[#e76624]",
  assets: "rounded-full bg-[#00b894] dark:bg-[#00a888]",
  code: "rounded-[1px] bg-muted-foreground",
  data: "rounded-[1px] border-[1.5px] border-muted-foreground",
  system: "bg-muted-foreground [clip-path:polygon(50%_0,100%_100%,0_100%)]",
  other: "rounded-full border-[1.5px] border-muted-foreground",
};

const PLACE_ICONS: Record<GraphPlace, typeof FolderClockIcon> = {
  temp: FolderClockIcon,
  repos: FolderGit2Icon,
};
const LARGEST_BUNDLE = 9_999;
/** Une ligne de boutons : dans un graphe étroit elle défile, au lieu de prendre la place du dessin. */
const ROW =
  "flex [scrollbar-width:none] *:shrink-0 @md:flex-wrap @max-md:overflow-x-auto @md:*:shrink";

const toggled = <Value,>(values: ReadonlyArray<Value>, value: Value) =>
  values.includes(value) ? values.filter((entry) => entry !== value) : [...values, value];

const nothing = () => undefined;

const sliderStyle = (value: number, { min, max }: { min: number; max: number }) => {
  const part = (value - min) / (max - min);
  return {
    "--settings-slider-progress": `${part * 100}%`,
    "--settings-slider-fill-offset": `${0.5 - part}rem`,
  } as CSSProperties;
};

/** Un graphe dans une zone de la fenêtre : mêmes boutons et même panneau latéral qu'une session. */
export default function AtlasGraphPane(
  props: GraphPane & {
    /** La zone a le focus : elle montre l'en-tête. */
    readonly active: boolean;
  },
) {
  const { folder, active } = props;
  const pane: GraphPane = { id: props.id, folder };
  const environmentId = usePrimaryEnvironmentId();
  const single = use(TopBarContext) === undefined;
  const { thread, draft } = useGraphStore((state) => state.lastSession);
  const mutationId = deriveWorkspaceMutationId(
    useQuietThreadVisibleTurnItems(thread),
    useThreadCheckpointSummaries(thread).at(-1)?.completedAt ?? null,
  );
  // Le panneau latéral de T3, avec ses onglets. Ses fichiers partent du plus haut dossier : ils restent ouverts
  // quand le centre du graphe change.
  const projects = useProjects().map((project) => project.workspaceRoot);
  const top = topFolder(folder, projects);
  const panelRef = graphPanelRef(environmentId ?? NO_ENVIRONMENT, pane.id, top);
  const panel = useRightPanelStore((state) =>
    selectThreadRightPanelState(state.byThreadKey, panelRef),
  );
  const shown = panel.isOpen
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
    const command = resolveShortcutCommand(event, keybindings, { context: shortcutContext() });
    if (command !== "rightPanel.toggle") return;
    event.preventDefault();
    togglePanel();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- écoute le raccourci du panneau latéral, comme une session quand elle a le focus
  useEffect(() => {
    if (!active) return;
    const listen = (event: KeyboardEvent) => onKeyDown(event);
    document.addEventListener("keydown", listen);
    return () => document.removeEventListener("keydown", listen);
  }, [active]);
  useNewSessionsIn(active ? folder : null);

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
                {shown === null ? panelToggle : null}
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
            {/* Relu à l'ouverture, au retour sur la fenêtre et après chaque modification de l'agent. */}
            <ReadFolder key={mutationId} root={folder} up={parentFolder(folder, projects)} />
            <GraphOfFolder
              key={folder}
              pane={pane}
              up={parentFolder(folder, projects)}
              top={top}
              panelRef={panelRef}
              panel={panel}
              shown={shown}
            />
          </>
        )}
      </section>
      {shown === null ? null : (
        <GraphFiles
          key={top}
          pane={pane}
          root={top}
          panelRef={panelRef}
          surfaces={panel.surfaces}
          shown={shown}
          panelToggle={panelToggle}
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

function ReadFolder({ root, up }: { readonly root: string; readonly up: string | null }) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- lit le disque
  useEffect(() => {
    const read = () => loadGraph(root);
    const stop = new AbortController();
    void followGraph(root, stop.signal);
    // Le dossier du dessus est lu d'avance : on peut remonter d'un double-clic à l'autre sans attendre.
    void read().then(() => {
      if (up !== null && !stop.signal.aborted && !useGraphStore.getState().reads[up])
        void loadGraph(up);
    });
    window.addEventListener("focus", read);
    return () => {
      stop.abort();
      window.removeEventListener("focus", read);
    };
  }, [root, up]);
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
}) {
  const { pane, up, top, panelRef, panel, shown } = props;
  const { id, folder: root } = pane;
  const view = useGraphView(pane);
  // Le fichier ou le dossier que montre le panneau latéral, sauf si on l'a désélectionné depuis.
  const opened = shown?.kind === "file" ? shown.relativePath : shown?.kind === "files" ? "" : null;
  const selectedPath = opened === null || view.cleared === panel ? null : fullPath(top, opened);
  const selected = selectedPath && (pathInside(root, selectedPath) ?? selectedPath);
  const { scan, failed } = useGraphRead(root);
  const sessionFolder = useLastSessionFolder();
  const actions = use(PaneActionsContext);
  const navigate = useNavigate();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- à l'ouverture, le graphe prend sa propre vue au lieu de suivre un autre graphe du même dossier
  useEffect(() => updateGraphView({ id, folder: root }), [id, root]);

  const byLinks = view.mode === "links";
  const nodes =
    scan && !byLinks
      ? buildGraph(scan.tree, view, { selected, expanded: expandedInside(root, view.expanded) })
      : [];
  const edges = scan && !byLinks && view.showLinks ? folderEdges(scan, nodes, view) : [];
  const counts = scan ? filterCounts((byLinks ? scan.linked : scan.files).values(), view) : null;
  const divisions = GRAPH_DIVISIONS.filter(
    ({ id: division, family }) => view.families.includes(family) && counts?.divisions.has(division),
  );
  const litDivisions = divisions
    .map(({ id: division }) => division)
    .filter((division) => !view.hiddenDivisions.includes(division));
  const extensions = [...(counts?.extensions ?? [])].toSorted((a, b) => b[1] - a[1]);
  const litExtensions = extensions
    .map(([extension]) => extension)
    .filter((extension) => isExtensionOn(extension, view));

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
  const goTo = (folder: string) => void navigate({ to: "/graph", search: { folder } });
  const center = (path: string) => {
    const folder = path ? childFolder(root, path) : up;
    if (folder !== null) goTo(folder);
  };
  const setFilters = (change: Partial<GraphFilters>) => setGraphFilters(pane, change);
  /** Les propriétés d'un filtre : un clic le bascule, un Ctrl+clic l'isole. */
  const filterToggle = (
    target: Parameters<typeof soloFilter>[1],
    lit: ReadonlyArray<string>,
    toggle: Partial<GraphFilters>,
  ) => ({
    pressed: lit.includes(target.id),
    onClick: (event: MouseEvent) => {
      const alone = event.ctrlKey || event.metaKey;
      setFilters(alone ? soloFilter(view, target, lit) : { before: null, ...toggle });
    },
  });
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
    onAddToChat: ({ url, name, path }: GraphNode) =>
      actions?.addToChat(
        url === undefined
          ? serializeComposerFileLink(fullPath(root, path))
          : `[${name.replace(/[[\]]/g, "")}](${url})`,
      ),
  };

  if (!scan || !counts)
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

  const notes = [
    failed && "Could not reread the folder: this is the last version read.",
    scan.truncated && "Folder too large: part of it is not shown.",
    scan.unreadable > 0 && `${scan.unreadable} folders could not be read.`,
    scan.links.broken > 0 &&
      (byLinks || view.showLinks) &&
      `${scan.links.broken.toLocaleString("en-US")} links lead to no file`,
    scan.hidden.length > 0 && `Not shown: ${scan.hidden.join(", ")}`,
  ].filter((note) => note !== false);

  return (
    <div className="@container flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-col gap-1.5 border-b border-border/60 px-3 py-2">
        <div className={cn("items-center gap-x-3 gap-y-1.5", ROW)}>
          <ToggleGroup
            aria-label="What places the files"
            value={[view.mode]}
            onValueChange={([mode]) => {
              if (mode === "folders" || mode === "links") setFilters({ mode });
            }}
          >
            <ToggleGroupItem value="folders">By folder</ToggleGroupItem>
            <ToggleGroupItem value="links">By link</ToggleGroupItem>
          </ToggleGroup>
          {byLinks ? null : (
            <Toggle
              variant="outline"
              size="xs"
              pressed={view.showLinks}
              onPressedChange={(showLinks) => setFilters({ showLinks })}
            >
              <span className="text-xs">Show links</span>
            </Toggle>
          )}
          {byLinks || view.showLinks ? (
            <ToggleGroup
              aria-label="Links shown"
              value={[view.direction]}
              onValueChange={([value]) => {
                const direction = DIRECTIONS.find((entry) => entry.value === value)?.value;
                if (direction) setFilters({ direction });
              }}
            >
              {DIRECTIONS.map(({ value, label, hint }) => (
                <SharedTooltipTrigger
                  key={value}
                  render={<ToggleGroupItem value={value} />}
                  label={hint}
                  side="bottom"
                >
                  {label}
                </SharedTooltipTrigger>
              ))}
            </ToggleGroup>
          ) : null}
          {byLinks
            ? FORCES.map(({ id: force, label, ...range }) => (
                <label
                  key={force}
                  className="flex items-center gap-1.5 text-xs text-muted-foreground"
                >
                  {label}
                  <input
                    type="range"
                    className="settings-slider w-20"
                    {...range}
                    value={view.forces[force]}
                    style={sliderStyle(view.forces[force], range)}
                    onChange={(event) =>
                      setFilters({
                        forces: { ...view.forces, [force]: Number(event.currentTarget.value) },
                      })
                    }
                  />
                  <span className="w-7 tabular-nums">{view.forces[force]}</span>
                </label>
              ))
            : null}
          <div className="ml-auto flex items-center justify-end gap-1.5 @md:flex-wrap">
            {sessionFolder !== null && !sameFolder(sessionFolder, root) ? (
              <SharedTooltipTrigger
                render={<Button size="xs" variant="outline" onClick={() => goTo(sessionFolder)} />}
                label={sessionFolder}
                side="bottom"
              >
                Switch project
              </SharedTooltipTrigger>
            ) : null}
            {byLinks ? null : (
              <>
                <BundleField
                  value={view.bundle}
                  // Changer le seuil replie aussi les bulles dépliées à la main.
                  onChange={(bundle) => {
                    updateGraphView(pane, { expanded: [] });
                    setFilters({ bundle });
                  }}
                />
                <span className="text-xs text-muted-foreground">Depth</span>
                <ToggleGroup
                  aria-label="Levels opened"
                  value={[String(view.depth)]}
                  onValueChange={([value]) => {
                    if (value === undefined) return;
                    setFilters({ depth: Number(value) });
                  }}
                >
                  {DEPTHS.map(({ value, label }) => (
                    <ToggleGroupItem key={value} value={String(value)}>
                      {label}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              </>
            )}
            <FileSurfaceAction
              label="Show the whole graph"
              onPress={() => setGraphCamera(pane, null)}
            >
              <MaximizeIcon className="size-3.5" />
            </FileSurfaceAction>
            <FileSurfaceAction label="Read the folder again" onPress={() => void loadGraph(root)}>
              <RefreshCwIcon className="size-3.5" />
            </FileSurfaceAction>
          </div>
        </div>
        <div className={cn("items-center gap-1.5", ROW)}>
          {GRAPH_FAMILIES.map(({ id, label }) => (
            <Toggle
              key={id}
              variant="outline"
              size="xs"
              {...filterToggle({ row: "families", id }, view.families, {
                families: toggled(view.families, id),
              })}
            >
              <span
                className={cn("size-2", SWATCHES[id], !view.families.includes(id) && "opacity-40")}
              />
              <span className="text-xs">{label}</span>
              <Count value={counts.families.get(id) ?? 0} />
            </Toggle>
          ))}
          {byLinks ? (
            <Toggle
              variant="outline"
              size="xs"
              pressed={view.notion}
              onPressedChange={(notion) => setFilters({ notion })}
            >
              <span
                aria-hidden
                className={cn(
                  "flex size-3 items-center justify-center rounded-xs border border-current text-4xs leading-none font-bold",
                  !view.notion && "opacity-40",
                )}
              >
                N
              </span>
              <span className="text-xs">Notion</span>
              <Count value={Object.keys(scan.links.notion).length} />
            </Toggle>
          ) : null}
          <span className="mx-1 h-4 w-px bg-border" />
          {GRAPH_PLACES.map(({ id: place, label, hint }) => {
            const Icon = PLACE_ICONS[place];
            return (
              <SharedTooltipTrigger
                key={place}
                render={
                  <Toggle
                    variant="outline"
                    size="xs"
                    pressed={view.places.includes(place)}
                    onPressedChange={() => setFilters({ places: toggled(view.places, place) })}
                  />
                }
                label={hint}
                side="bottom"
              >
                <Icon className={cn("size-3.5", !view.places.includes(place) && "opacity-40")} />
                <span className="text-xs">{label}</span>
                <Count value={counts.places.get(place) ?? 0} />
              </SharedTooltipTrigger>
            );
          })}
        </div>
        {divisions.length > 0 ? (
          <div className={cn("gap-1", ROW)}>
            {divisions.map(({ id: division, family, label }) => {
              const on = !view.hiddenDivisions.includes(division);
              return (
                <Toggle
                  key={division}
                  size="xs"
                  {...filterToggle({ row: "divisions", id: division }, litDivisions, {
                    hiddenDivisions: toggled(view.hiddenDivisions, division),
                  })}
                >
                  <span className={cn("size-2", SWATCHES[family], !on && "opacity-40")} />
                  <span className="text-xs">{label}</span>
                  <Count value={counts.divisions.get(division) ?? 0} />
                </Toggle>
              );
            })}
          </div>
        ) : null}
        {extensions.length > 0 ? (
          <div className={cn("max-h-15 gap-1 overflow-y-auto", ROW)}>
            {extensions.map(([extension, count]) => (
              <Toggle
                key={extension}
                size="xs"
                {...filterToggle(
                  { row: "extensions", id: extension },
                  litExtensions,
                  view.onlyExtensions
                    ? { onlyExtensions: toggled(view.onlyExtensions, extension) }
                    : { hiddenExtensions: toggled(view.hiddenExtensions, extension) },
                )}
              >
                <span className="font-mono text-xs">{extension || "no extension"}</span>
                <Count value={count} />
              </Toggle>
            ))}
          </div>
        ) : null}
      </div>
      <div className="relative flex min-h-0 min-w-0 flex-1">
        {byLinks ? (
          <LinksCanvas data={scan} {...canvas} />
        ) : (
          <>
            <GraphCanvas nodes={nodes} edges={edges} {...canvas} />
            {nodes.length === 1 ? (
              <NothingHere>
                {counts.families.size === 0
                  ? "This folder is empty. Open a session of a project, then choose Switch project."
                  : "No file here for these filters."}
              </NothingHere>
            ) : null}
          </>
        )}
        <GraphFolders top={top} center={root} onOpen={goTo} />
      </div>
      {notes.length > 0 ? (
        <p className="shrink-0 truncate border-t border-border/60 px-3 py-1 text-2xs text-muted-foreground">
          {notes.join(" · ")}
        </p>
      ) : null}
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
  const path = shown.kind === "file" ? shown.relativePath : shown.kind === "files" ? "" : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- retient ce que montre le panneau de T3, quel que soit le clic qui l'a ouvert
  useEffect(() => {
    if (path !== null) visitInGraphPanel(panelRef, fullPath(root, path));
  }, [panelRef, root, path]);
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
          cwd={root}
          projectName={folderName(root)}
          projectId={undefined}
          threadRef={panelRef}
          composerDraftTarget={props.composerTarget}
          keybindings={keybindings}
          availableEditors={availableEditors}
          openInShortcutEnabled={false}
          hideExplorer
          relativePath={shown.kind === "file" ? shown.relativePath : null}
          revealLine={shown.kind === "file" ? shown.revealLine : null}
          revealRequestId={shown.kind === "file" ? shown.revealRequestId : 0}
          onOpenFile={(path, tabMode) => store().openFile(panelRef, path, undefined, tabMode)}
          onNavigateFolder={(path, trail, keepSource) =>
            store().navigateFolder(panelRef, shown.id, path, trail, keepSource)
          }
          folderTrail={shown.folderTrail}
          onPendingChange={(path, isPending) =>
            setPending((current) => {
              const id = `file:${path}`;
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

/** Au-delà de ce nombre, un dossier regroupe ses fichiers. On glisse dessus, ou on clique et on tape. */
function BundleField(props: {
  readonly value: number;
  readonly onChange: (value: number) => void;
}) {
  return (
    <NumberField
      size="sm"
      className="w-auto"
      value={props.value}
      min={1}
      max={LARGEST_BUNDLE}
      onValueChange={(value) => {
        if (value !== null) props.onChange(value);
      }}
    >
      <NumberFieldPrimitive.ScrubArea className="flex cursor-ew-resize items-center gap-1.5">
        <SharedTooltipTrigger
          render={<span className="text-xs text-muted-foreground" />}
          label="Folders with more items than this show a +N bubble. Drag, or click and type."
          side="bottom"
        >
          Group above
        </SharedTooltipTrigger>
        <NumberFieldGroup className="w-14">
          <NumberFieldInput
            aria-label="Group above"
            className="cursor-ew-resize focus:cursor-text"
            onFocus={(event) => event.currentTarget.select()}
          />
        </NumberFieldGroup>
      </NumberFieldPrimitive.ScrubArea>
    </NumberField>
  );
}

function Count({ value }: { readonly value: number }) {
  return (
    <span className="text-xs font-normal text-muted-foreground tabular-nums">
      {value.toLocaleString("en-US")}
    </span>
  );
}
