// [Atlas] A36 : la place du petit globe en bas de la barre des sessions, au-dessus des quotas. Cachée en mode normal.
// Une carte comme celles des groupes (`AtlasSectionCard`), mais qui ne défile pas.
import { lazy, Suspense } from "react";

import { useAtlasNormalMode } from "../modes/AtlasModes";
import { useGlobeOptions } from "./globeStore";

const MiniGlobe = lazy(() =>
  import("./AtlasGlobePane").then(({ MiniGlobe: component }) => ({ default: component })),
);

/** La liste s'arrête net, au même écart qu'entre deux cartes, au lieu de s'estomper contre celle-ci. */
const LIST = `div:has(> [data-sidebar="footer"] > [data-atlas="A36"]) > div > [data-slot="scroll-area-viewport"]`;
const CUT = `
${LIST} { --scroll-area-overflow-y-end: 0px !important; }
${LIST} > [data-sidebar="content"] > [data-sidebar="group"]:last-child { padding-bottom: 0; }`;

export function GlobeSquare() {
  const isInSidebar = useGlobeOptions((options) => options.isInSidebar);
  if (useAtlasNormalMode() || !isInSidebar) return null;
  return (
    <div
      data-atlas="A36"
      className="mx-0.5 mt-1 shrink-0 overflow-hidden rounded-xl border border-sidebar-border"
    >
      <style>{CUT}</style>
      <div className="mx-auto aspect-square w-full max-w-64">
        <Suspense fallback={null}>
          <MiniGlobe />
        </Suspense>
      </div>
    </div>
  );
}
