// [Atlas] A41 : dans le détail de session, les plugins puis les skills chargés, dans l'ordre d'arrivée. Un compactage
// vide les deux listes ; ce que Claude Code remet aussitôt dans le contexte y revient. Un clic sur un skill ouvre son
// `SKILL.md` dans le panneau latéral.
import { useAtomValue } from "@effect/atom-react";
import type { LoadedContext } from "@t3tools/contracts/atlas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Atom from "effect/reactivity/Atom";
import { use } from "react";

import { HiddenThreadContext } from "../../components/chat/backgroundThread";
import { ThreadDetailsSection } from "../../components/chat/ThreadDetailsSection";
import { useRightPanelStore } from "../../rightPanelStore";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { pathInside } from "../graph/graph";
import { followRoute } from "../graph/graphStore";
import { LOADED_ITEMS, skillName } from "./loadedItems";

/** Un seul suivi par session, partagé par les deux listes, arrêté quand plus rien ne le montre. */
const loadedAtom = Atom.family((threadId: string) =>
  Atom.make<LoadedContext | null>((get) => {
    const stop = new AbortController();
    get.addFinalizer(() => stop.abort());
    void followRoute<LoadedContext>("/api/atlas/graph/loaded", threadId, stop.signal, (loaded) =>
      get.setSelf(loaded),
    );
    return null;
  }).pipe(Atom.withLabel(`atlas-loaded:${threadId}`)),
);
const NOTHING_ATOM = Atom.make<LoadedContext | null>(null);

export function AtlasLoaded(props: {
  readonly kind: (typeof LOADED_ITEMS)[number]["id"];
  readonly threadRef: ScopedThreadRef;
  /** Dossier d'où partent les fichiers du panneau latéral. */
  readonly cwd: string | null;
}) {
  const { kind, threadRef, cwd } = props;
  const isHidden = use(HiddenThreadContext);
  // La route lit les sessions de ce PC, pas celles d'une autre machine.
  const isHere = usePrimaryEnvironmentId() === threadRef.environmentId;
  const loaded = useAtomValue(isHere && !isHidden ? loadedAtom(threadRef.threadId) : NOTHING_ATOM);
  const values = loaded?.[kind] ?? [];
  if (values.length === 0) return null;
  const open = (path: string) =>
    useRightPanelStore
      .getState()
      .openFile(threadRef, (cwd === null ? null : pathInside(cwd, path)) ?? path);
  return (
    <ThreadDetailsSection
      headingId={`thread-details-${kind}-heading`}
      title={LOADED_ITEMS.find(({ id }) => id === kind)!.label}
    >
      <ol data-atlas-loaded className="max-h-48 overflow-y-auto text-xs">
        {values.map((value) => (
          <li key={value} className="text-foreground/80">
            {kind === "skills" ? (
              <button
                type="button"
                className="block w-full truncate rounded-md px-2.5 py-1 text-start outline-none hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                onClick={() => open(value)}
              >
                {skillName(value)}
              </button>
            ) : (
              <span className="block truncate px-2.5 py-1">{value}</span>
            )}
          </li>
        ))}
      </ol>
    </ThreadDetailsSection>
  );
}
