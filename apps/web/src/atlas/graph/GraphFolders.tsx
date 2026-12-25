// [Atlas] A35 : la petite arborescence posée sur le graphe, du second brain aux projets. Un clic en fait le centre.
import type { GraphFolder } from "@t3tools/contracts";
import { useEffect } from "react";

import { cn } from "../../lib/utils";
import { childFolder, pathInside } from "./graph";
import { loadFolders, useGraphStore } from "./graphStore";

interface Entry {
  readonly folder: string;
  readonly name: string;
  readonly level: number;
}
const listEntries = ([name, folders]: GraphFolder, folder: string, level = 0): Entry[] => [
  { folder, name, level },
  ...folders.flatMap((child) => listEntries(child, childFolder(folder, child[0]), level + 1)),
];

export function GraphFolders(props: {
  readonly top: string;
  readonly center: string;
  readonly onOpen: (folder: string) => void;
}) {
  const { top, center, onOpen } = props;
  const tree = useGraphStore((state) => state.folders[top]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- lit le disque
  useEffect(() => void loadFolders(top), [top]);
  if (!tree) return null;
  const entries = listEntries(tree, top);
  // Le centre lui-même, ou le projet qui le contient.
  const current = entries.findLast(({ folder }) => pathInside(folder, center) !== null);
  return (
    <nav
      aria-label="Projects"
      className="pointer-events-none absolute top-2 left-2 hidden max-h-[calc(100%-3rem)] max-w-52 flex-col items-start overflow-y-auto @md:flex"
    >
      {entries.map((entry) => (
        <button
          key={entry.folder}
          type="button"
          aria-current={entry === current ? "location" : undefined}
          onClick={() => onOpen(entry.folder)}
          style={{ marginInlineStart: `${entry.level * 0.75}rem` }}
          className={cn(
            "pointer-events-auto max-w-full cursor-pointer truncate rounded-sm bg-background/85 px-1 text-left text-2xs leading-4.5 hover:text-foreground",
            entry === current ? "font-medium text-foreground" : "text-muted-foreground",
          )}
        >
          {entry.name}
        </button>
      ))}
    </nav>
  );
}
