// [Atlas] A23 : boutons « diviser » dans l'en-tête de la session, à côté du bouton des détails.
// Fichier à part : AtlasPanes importe ChatView, qui affiche ces boutons.
import { Columns2Icon, GlobeIcon, Rows2Icon, WaypointsIcon } from "lucide-react";
import { createContext, use, type ComponentProps, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { Button } from "../../components/ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../components/ui/tooltip";
import { cn } from "../../lib/utils";
import { useAtlasNormalMode } from "../modes/AtlasModes";

// Les actions de la zone qui contient la vue, lues par les boutons de l'en-tête de la session.
export const PaneActionsContext = createContext<{
  /** Elle a la main : son en-tête et ses boutons sont dans la barre du haut. */
  readonly isActive: boolean;
  readonly split: (dir: "row" | "col") => void;
  readonly addGraph: () => void; // [Atlas] A35
  readonly addGlobe: () => void; // [Atlas] A36
  /** [Atlas] A36 : ferme la zone du globe et le met en petit dans la barre des sessions. */
  readonly shrinkGlobe: () => void;
  /** [Atlas] A35 : montre un fichier ou un dossier, par son chemin complet, dans le graphe ouvert ou un nouveau. */
  readonly openInGraph: (path: string, line?: number) => void;
  /** [Atlas] A35 : écrit un lien dans la saisie de la session affichée à côté, et y met le curseur. */
  readonly addToChat: (link: string) => void;
} | null>(null);

// La barre du haut commune des zones ; `undefined` : une seule zone, l'en-tête reste à sa place.
export const TopBarContext = createContext<HTMLElement | null | undefined>(undefined);

/** Plusieurs zones : les détails de chaque session restent dans la sienne, un clic ailleurs ne les ferme pas. */
export const useKeepsDetails = () => use(TopBarContext) !== undefined;

/** Un en-tête : à sa place, ou dans la barre du haut commune quand il y a plusieurs zones. */
export function InTopBar({ children }: { readonly children: ReactNode }) {
  const topBar = use(TopBarContext);
  if (topBar === undefined) return children;
  return topBar === null ? null : createPortal(children, topBar);
}

/** L'en-tête de la session ; son titre laisse la place de nos boutons, quatre avec le globe, que T3 ne compte pas. */
export function AtlasTopBarHeader(props: ComponentProps<"header">) {
  const margin = useAtlasNormalMode() ? "[&>:last-child]:mr-24" : "[&>:last-child]:mr-32";
  const isInTopBar = use(TopBarContext) !== undefined;
  // Une session garde ses panneaux pendant qu'un graphe a la main, mais la barre du haut est à lui.
  if (use(PaneActionsContext)?.isActive === false) return null;
  return (
    <InTopBar>
      {/* Dans la barre commune, son fond cacherait le trait du bas. */}
      <header {...props} className={cn(props.className, margin, isInTopBar && "bg-transparent")} />
    </InTopBar>
  );
}

/** Diviser à droite / en bas, à côté du bouton des détails de la session ; rien hors des zones. */
export function AtlasPaneButtons() {
  const actions = use(PaneActionsContext);
  const isNormal = useAtlasNormalMode();
  if (actions === null) return null;
  return (
    <>
      <HeaderButton label="Split right" onClick={() => actions.split("row")}>
        <Columns2Icon className="size-4" />
      </HeaderButton>
      <HeaderButton label="Split down" onClick={() => actions.split("col")}>
        <Rows2Icon className="size-4" />
      </HeaderButton>
      <HeaderButton label="Split right with the graph" onClick={actions.addGraph}>
        <WaypointsIcon className="size-4" />
      </HeaderButton>
      {isNormal ? null : (
        <HeaderButton label="Split right with the globe" onClick={actions.addGlobe}>
          <GlobeIcon className="size-4" />
        </HeaderButton>
      )}
    </>
  );
}

function HeaderButton(props: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={props.label}
            onClick={props.onClick}
            className="shrink-0 [-webkit-app-region:no-drag]"
          />
        }
      >
        {props.children}
      </TooltipTrigger>
      <TooltipPopup side="bottom">{props.label}</TooltipPopup>
    </Tooltip>
  );
}
