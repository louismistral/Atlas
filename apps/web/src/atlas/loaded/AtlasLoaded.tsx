// [Atlas] A41 : dans le détail de session, les plugins puis les skills chargés, dans l'ordre d'arrivée. Un compactage
// vide les deux listes ; ce que Claude Code remet aussitôt dans le contexte y revient.
import { useAtomValue } from "@effect/atom-react";
import type { LoadedContext } from "@t3tools/contracts/atlas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Atom from "effect/reactivity/Atom";
import { use } from "react";

import { HiddenThreadContext } from "../../components/chat/backgroundThread";
import { ThreadDetailsSection } from "../../components/chat/ThreadDetailsSection";
import { usePrimaryEnvironmentId } from "../../state/environments";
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
}) {
  const { kind, threadRef } = props;
  const isHidden = use(HiddenThreadContext);
  // La route lit les sessions de ce PC, pas celles d'une autre machine.
  const isHere = usePrimaryEnvironmentId() === threadRef.environmentId;
  const loaded = useAtomValue(isHere && !isHidden ? loadedAtom(threadRef.threadId) : NOTHING_ATOM);
  const values = loaded?.[kind] ?? [];
  if (values.length === 0) return null;
  return (
    <ThreadDetailsSection
      headingId={`thread-details-${kind}-heading`}
      title={LOADED_ITEMS.find(({ id }) => id === kind)!.label}
    >
      <ol data-atlas-loaded className="max-h-48 overflow-y-auto text-xs">
        {values.map((value) => (
          <li key={value} className="truncate px-2.5 py-1 text-foreground/80">
            {kind === "skills" ? skillName(value) : value}
          </li>
        ))}
      </ol>
    </ThreadDetailsSection>
  );
}
