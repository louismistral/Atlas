// [Atlas] A35 : l'icône du graphe derrière un lien de fichier du chat. Elle ouvre le graphe à côté, ou prend celui qui
// est ouvert, y sélectionne le fichier et l'ouvre dans son panneau latéral.
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { WaypointsIcon } from "lucide-react";
import { type ComponentProps, use } from "react";

import { MarkdownFileLink } from "../../components/chat/MarkdownFileLink";
import { SharedTooltipTrigger } from "../../components/ui/shared-tooltip";
import { toastManager } from "../../components/ui/toast";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { PaneActionsContext } from "../panes/paneActions";
import { GRAPH_PANEL } from "./graphStore";

export function OpenInGraph(props: {
  readonly environmentId: EnvironmentId | null | undefined;
  readonly threadRef: ScopedThreadRef | undefined;
  /** Le chemin complet, cherché au clic ; null : aucun fichier. */
  readonly findPath: () => Promise<string | null>;
  readonly line?: number | undefined;
}) {
  const { environmentId, threadRef, findPath, line } = props;
  const primary = usePrimaryEnvironmentId();
  const actions = use(PaneActionsContext);
  // Rien dans les fichiers ouverts à côté du graphe : le graphe y suit déjà les liens.
  const isInChat = threadRef !== undefined && !threadRef.threadId.startsWith(GRAPH_PANEL);
  if (!isInChat || actions === null || primary === null || environmentId !== primary) return null;
  const open = async () => {
    const path = await findPath().catch(() => null);
    if (path === null) toastManager.add({ type: "error", title: "No file found for this link" });
    else actions.openInGraph(path, line);
  };
  return (
    <SharedTooltipTrigger
      render={
        <button
          type="button"
          aria-label="Open in the graph"
          data-atlas="A35"
          className="mx-0.5 inline-flex size-4 cursor-pointer items-center justify-center rounded-sm align-middle text-muted-foreground select-none hover:bg-accent hover:text-foreground"
          onClick={() => void open()}
        />
      }
      label="Open in the graph"
    >
      <WaypointsIcon className="size-3" />
    </SharedTooltipTrigger>
  );
}

/** Le lien de fichier de T3, avec l'icône derrière. */
export function MarkdownFileLinkWithGraph(props: ComponentProps<typeof MarkdownFileLink>) {
  return (
    <>
      <MarkdownFileLink {...props} />
      <OpenInGraph
        environmentId={props.environmentId}
        threadRef={props.threadRef}
        findPath={props.resolveDragPath}
      />
    </>
  );
}
