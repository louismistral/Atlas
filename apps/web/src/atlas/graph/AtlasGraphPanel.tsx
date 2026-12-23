// [Atlas] A35 : panneau Graph. Le dossier de la session en arbre radial, trié par famille et par extension ;
// un fichier cliqué s'ouvre et s'édite à côté, dans l'éditeur de fichiers de T3.
import { graphOpensOutside } from "@t3tools/contracts";
import {
  ExternalLinkIcon,
  MaximizeIcon,
  PanelRightOpenIcon,
  RefreshCwIcon,
  XIcon,
} from "lucide-react";
import { useEffect } from "react";

import type { RightPanelSurfaceContentProps } from "../../components/chat/RightPanelSurfaceContent";
import FilePreviewPanel from "../../components/files/FilePreviewPanel";
import { FileSurfaceAction } from "../../components/files/fileSurfaceChrome";
import { Button } from "../../components/ui/button";
import { Spinner } from "../../components/ui/spinner";
import { toastManager } from "../../components/ui/toast";
import { Toggle } from "../../components/ui/toggle";
import { ToggleGroup, ToggleGroupItem } from "../../components/ui/toggle-group";
import { cn } from "../../lib/utils";
import { useRightPanelStore } from "../../rightPanelStore";
import { usePrimaryEnvironmentId } from "../../state/environments";
import {
  buildGraph,
  extensionCounts,
  extensionFamily,
  GRAPH_FAMILIES,
  type GraphFamily,
} from "./graph";
import { GraphCanvas } from "./GraphCanvas";
import {
  graphRoot,
  loadGraph,
  openGraphFile,
  setGraphFilters,
  updateGraphRoot,
  useGraphStore,
} from "./graphStore";

const DEPTHS = [
  { value: 1, label: "1" },
  { value: 2, label: "2" },
  { value: 3, label: "3" },
  { value: 4, label: "4" },
  { value: 99, label: "All" },
];

// Trois teintes au plus restent distinctes pour tout le monde ; code et le reste sont gris, avec une autre forme.
const SWATCHES: Record<GraphFamily, string> = {
  instructions: "rounded-full bg-[#257de0] dark:bg-[#338ced]",
  work: "rounded-full bg-[#f47230] dark:bg-[#e76624]",
  assets: "rounded-full bg-[#00b894] dark:bg-[#00a888]",
  code: "rounded-[1px] bg-muted-foreground",
  other: "rounded-full border-[1.5px] border-muted-foreground",
};

const toggled = <Value,>(values: ReadonlyArray<Value>, value: Value) =>
  values.includes(value) ? values.filter((entry) => entry !== value) : [...values, value];

export default function AtlasGraphPanel(props: RightPanelSurfaceContentProps) {
  const root = props.files.workspaceRoot;
  const onThisComputer = usePrimaryEnvironmentId() === props.environmentId;
  if (!root || !onThisComputer)
    return (
      <p className="m-auto max-w-xs p-6 text-center text-sm text-muted-foreground">
        The graph reads folders on this computer only. Open a session that works in one.
      </p>
    );
  return (
    <>
      {/* Relu à l'ouverture de l'onglet et après chaque modification d'un agent. */}
      {props.visible ? <ReadFolder key={props.workspaceMutationId} root={root} /> : null}
      <GraphOfFolder key={root} {...props} root={root} />
    </>
  );
}

function ReadFolder({ root }: { readonly root: string }) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- lit le disque
  useEffect(() => {
    void loadGraph(root);
  }, [root]);
  return null;
}

function GraphOfFolder({
  root,
  ...props
}: RightPanelSurfaceContentProps & { readonly root: string }) {
  const { files, visible, workspaceMutationId, threadRef } = props;
  const filters = useGraphStore((state) => state.filters);
  const scan = useGraphStore((state) => graphRoot(state, root).scan);
  const failed = useGraphStore((state) => graphRoot(state, root).failed);
  const selected = useGraphStore((state) => graphRoot(state, root).selected);
  const opened = useGraphStore((state) => graphRoot(state, root).toggled);
  const expanded = useGraphStore((state) => graphRoot(state, root).expanded);

  const nodes = scan ? buildGraph(scan.tree, { ...filters, toggled: opened, expanded }) : [];
  const extensions = scan ? [...extensionCounts(scan.tree)].toSorted((a, b) => b[1] - a[1]) : [];
  const familyCount = (family: GraphFamily) =>
    extensions.reduce(
      (sum, [extension, count]) => (extensionFamily(extension) === family ? sum + count : sum),
      0,
    );
  const offered = extensions.filter(([extension]) =>
    filters.families.includes(extensionFamily(extension)),
  );

  const select = (path: string | null) => {
    const node = nodes.find((entry) => entry.kind === "file" && entry.path === path);
    const { camera } = graphRoot(useGraphStore.getState(), root);
    updateGraphRoot(root, {
      selected: path,
      // L'aperçu prend la moitié du panneau : le point cliqué revient au centre de ce qui reste.
      ...(camera && node && selected === null
        ? { camera: { ...camera, x: node.x, y: node.y } }
        : {}),
    });
  };
  const openOutside = (path: string) =>
    void openGraphFile(`${root}/${path}`).then((done) => {
      if (!done) toastManager.add({ type: "error", title: `Unable to open ${path}` });
    });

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

  const notes = [
    failed && "Could not reread the folder: this is the last version read.",
    scan.truncated && "Folder too large: part of it is not shown.",
    scan.unreadable > 0 && `${scan.unreadable} folders could not be read.`,
    scan.hidden.length > 0 && `Not shown: ${scan.hidden.join(", ")}`,
  ].filter((note) => note !== false);

  return (
    <div data-atlas="A35" className="@container flex min-h-0 flex-1 flex-col bg-background">
      <div className="flex shrink-0 flex-col gap-1.5 border-b border-border/60 px-3 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {GRAPH_FAMILIES.map(({ id, label }) => (
            <Toggle
              key={id}
              variant="outline"
              size="xs"
              pressed={filters.families.includes(id)}
              onPressedChange={() => setGraphFilters({ families: toggled(filters.families, id) })}
            >
              <span
                className={cn(
                  "size-2",
                  SWATCHES[id],
                  !filters.families.includes(id) && "opacity-40",
                )}
              />
              <span className="text-xs">{label}</span>
              <Count value={familyCount(id)} />
            </Toggle>
          ))}
          <div className="ml-auto flex items-center gap-1.5">
            <span className="text-xs text-muted-foreground">Depth</span>
            <ToggleGroup
              aria-label="Levels opened"
              value={[String(filters.depth)]}
              onValueChange={([value]) => {
                if (value === undefined) return;
                setGraphFilters({ depth: Number(value) });
                updateGraphRoot(root, { toggled: {}, camera: null });
              }}
            >
              {DEPTHS.map(({ value, label }) => (
                <ToggleGroupItem key={value} value={String(value)}>
                  {label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            <FileSurfaceAction
              label="Show the whole graph"
              onPress={() => updateGraphRoot(root, { camera: null })}
            >
              <MaximizeIcon className="size-3.5" />
            </FileSurfaceAction>
            <FileSurfaceAction label="Read the folder again" onPress={() => void loadGraph(root)}>
              <RefreshCwIcon className="size-3.5" />
            </FileSurfaceAction>
          </div>
        </div>
        {offered.length > 1 ? (
          <div className="flex max-h-15 flex-wrap gap-1 overflow-y-auto">
            {offered.map(([extension, count]) => (
              <Toggle
                key={extension}
                size="xs"
                pressed={!filters.hiddenExtensions.includes(extension)}
                onPressedChange={() =>
                  setGraphFilters({
                    hiddenExtensions: toggled(filters.hiddenExtensions, extension),
                  })
                }
              >
                <span className="font-mono text-xs">{extension || "no extension"}</span>
                <Count value={count} />
              </Toggle>
            ))}
          </div>
        ) : null}
      </div>
      <div className="flex min-h-0 flex-1 flex-col @2xl:flex-row">
        <div className="relative flex min-h-0 min-w-0 flex-1">
          <GraphCanvas
            root={root}
            nodes={nodes}
            selected={selected}
            onSelect={select}
            onOpenOutside={openOutside}
          />
          {nodes.length === 1 ? (
            <p className="pointer-events-none absolute inset-x-0 top-6 text-center text-sm text-muted-foreground">
              No file here for these filters.
            </p>
          ) : null}
        </div>
        {selected === null ? null : (
          <div className="flex min-h-0 min-w-0 flex-1 flex-col border-t border-border/60 @2xl:border-t-0 @2xl:border-l">
            <FilePreviewPanel
              key={`${props.environmentId}:${root}`}
              environmentId={props.environmentId}
              cwd={root}
              projectName={files.projectName ?? ""}
              projectId={files.projectId}
              threadRef={threadRef}
              composerDraftTarget={props.composerDraftTarget}
              keybindings={props.keybindings}
              availableEditors={files.availableEditors}
              openInShortcutEnabled={visible}
              relativePath={selected}
              revealLine={null}
              revealRequestId={0}
              onOpenFile={select}
              onAttachFile={files.onAttachFile}
              onNavigateFolder={() => useRightPanelStore.getState().open(threadRef, "files")}
              folderTrail={undefined}
              onPendingChange={files.onPendingChange}
              selectedFilePending={files.pendingSurfaceIds.has(`file:${selected}`)}
              workspaceMutationId={workspaceMutationId}
              explorerReplacement={
                <>
                  {graphOpensOutside(selected) ? (
                    <FileSurfaceAction
                      label="Open in its app"
                      onPress={() => openOutside(selected)}
                    >
                      <ExternalLinkIcon className="size-3.5" />
                    </FileSurfaceAction>
                  ) : null}
                  <FileSurfaceAction
                    label="Open in a tab"
                    onPress={() => files.onOpenFile(selected)}
                  >
                    <PanelRightOpenIcon className="size-3.5" />
                  </FileSurfaceAction>
                  <FileSurfaceAction label="Close the file" onPress={() => select(null)}>
                    <XIcon className="size-3.5" />
                  </FileSurfaceAction>
                </>
              }
            />
          </div>
        )}
      </div>
      {notes.length > 0 ? (
        <p className="shrink-0 truncate border-t border-border/60 px-3 py-1 text-2xs text-muted-foreground">
          {notes.join(" · ")}
        </p>
      ) : null}
    </div>
  );
}

function Count({ value }: { readonly value: number }) {
  return (
    <span className="text-xs font-normal text-muted-foreground tabular-nums">
      {value.toLocaleString("en-US")}
    </span>
  );
}
