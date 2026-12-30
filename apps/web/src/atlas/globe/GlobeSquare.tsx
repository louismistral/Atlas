// [Atlas] A36 : la place du petit globe en bas de la barre des sessions, au-dessus des quotas. Cachée en mode normal.
import { lazy, Suspense } from "react";

import { useAtlasNormalMode } from "../modes/AtlasModes";
import { useGlobeOptions } from "./globeStore";

const MiniGlobe = lazy(() =>
  import("./AtlasGlobePane").then(({ MiniGlobe: component }) => ({ default: component })),
);

export function GlobeSquare() {
  const isInSidebar = useGlobeOptions((options) => options.isInSidebar);
  if (useAtlasNormalMode() || !isInSidebar) return null;
  return (
    <div data-atlas="A36" className="mx-auto aspect-square w-full max-w-64 shrink-0">
      <Suspense fallback={null}>
        <MiniGlobe />
      </Suspense>
    </div>
  );
}
