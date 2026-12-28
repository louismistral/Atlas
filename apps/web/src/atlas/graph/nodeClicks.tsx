// [Atlas] A35 : un clic, un double-clic ou un clic droit sur un nœud, et la bulle du nœud survolé : pareils dans tous
// les graphes.
import { graphOpensOutside } from "@t3tools/contracts/atlas";
import { type MouseEvent, useRef } from "react";

import { contextMenuSourceOf } from "../../contextMenuSource";
import { cn } from "../../lib/utils";
import { readLocalApi } from "../../localApi";
import type { GraphFilters, GraphNode } from "./graph";
import { expandGraphFolder, type GraphPane } from "./graphStore";
import type { linkSide } from "./links";
import { formatTokens } from "./tokens";

// Laisse au double-clic le temps d'arriver avant que l'aperçu ne décale le graphe sous le curseur.
const DOUBLE_CLICK_MS = 250;

export interface NodeActions {
  readonly pane: GraphPane;
  readonly selected: string | null;
  /** Clic sur un fichier, un dossier ou une page Notion ; null : dans le vide. */
  readonly onSelect: (node: GraphNode | null) => void;
  readonly onOpenOutside: (path: string) => void;
  /** Double-clic sur un dossier : il devient le centre ; `""`, le centre lui-même : on remonte. */
  readonly onCenter: (path: string) => void;
  readonly onAddToChat: (node: ChatNode) => void;
}
type ChatNode = Pick<GraphNode, "path" | "name" | "url">;
/** Clic droit : la lettre du raccourci vient d'A26, la première du libellé. */
export function showNodeMenu(
  event: MouseEvent,
  node: ChatNode,
  onAddToChat: NodeActions["onAddToChat"],
) {
  void readLocalApi()
    ?.contextMenu.show(
      [{ id: "add-to-chat", label: "Add to chat" }],
      { x: event.clientX, y: event.clientY },
      contextMenuSourceOf(event),
    )
    .then((clicked) => {
      if (clicked !== null) onAddToChat(node);
    });
}

export function useNodeClicks(
  actions: NodeActions,
  nodeAt: (event: { clientX: number; clientY: number }) => GraphNode | null,
  /** Le nœud quitte le curseur : il n'est plus survolé. */
  onLeave: () => void,
) {
  const { pane, selected } = actions;
  const click = useRef<{
    node: GraphNode;
    timer?: ReturnType<typeof setTimeout>;
  } | null>(null);
  const onClick = (event: { clientX: number; clientY: number; detail: number }) => {
    // Des clics qui s'enchaînent se comptent 1, 2, 3, 4 : chaque nombre pair finit un double-clic.
    if (event.detail % 2 === 0) {
      const last = click.current;
      click.current = null;
      clearTimeout(last?.timer);
      if (last?.node.kind === "folder") {
        onLeave();
        actions.onCenter(last.node.path);
      } else if (last?.node.kind === "file" && graphOpensOutside(last.node.name))
        actions.onOpenOutside(last.node.path);
      return;
    }
    const node = nodeAt(event);
    click.current = null;
    if (!node) {
      actions.onSelect(null);
    } else if (node.kind === "more") {
      expandGraphFolder(pane, node.parent!, selected);
    } else {
      const hasDoubleClick =
        node.kind === "folder" || (node.kind === "file" && graphOpensOutside(node.name));
      const timer = setTimeout(() => actions.onSelect(node), hasDoubleClick ? DOUBLE_CLICK_MS : 0);
      click.current = { node, timer };
    }
  };
  const onContextMenu = (event: MouseEvent) => {
    event.preventDefault();
    const node = nodeAt(event);
    if (node && node.kind !== "more") showNodeMenu(event, node, actions.onAddToChat);
  };
  return { onClick, onContextMenu };
}

/** En bas à gauche : le chemin du nœud survolé, et ce qu'il contient ou ses liens. */
export function NodeHint(props: {
  readonly node: GraphNode;
  readonly sides: ReadonlyArray<NonNullable<ReturnType<typeof linkSide>>>;
  readonly direction: GraphFilters["direction"];
  /** La petite carte de la roue est déjà dans ce coin. */
  readonly isBesideMap?: boolean;
}) {
  const { node, sides, direction, isBesideMap } = props;
  const count = (side: "link" | "backlink") => sides.filter((entry) => entry[side]).length;
  return (
    <div
      className={cn(
        "pointer-events-none absolute bottom-15 left-2 flex max-w-[calc(100%-1rem)] @5xl:bottom-2 @5xl:max-w-[calc(50%-12rem)] rounded-md border border-border/60 bg-popover px-2 py-1 text-xs text-popover-foreground",
        isBesideMap && "left-25 max-w-[calc(100%-7rem)] @5xl:max-w-[calc(50%-18rem)]",
      )}
    >
      <span className="truncate">{(node.kind === "notion" ? "" : node.path) || node.name}</span>
      <span className="shrink-0 whitespace-pre text-muted-foreground">
        {node.kind === "folder" || node.kind === "more"
          ? ` · ${node.count.toLocaleString("en-US")} files`
          : null}
        {node.kind === "notion" ? ` · Notion ${node.isDatabase ? "database" : "page"}` : null}
        {node.tokens ? ` · ${formatTokens(node.tokens)} tokens` : null}
        {sides.length > 0
          ? [
              direction === "backlinks" ? "" : ` · ${count("link")} links`,
              direction === "links" ? "" : ` · ${count("backlink")} backlinks`,
            ].join("")
          : null}
      </span>
    </div>
  );
}
