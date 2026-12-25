// [Atlas] A35 : en haut à gauche du graphe, le projet au centre. Le survoler ouvre l'arborescence, du second brain aux
// projets ; un clic en met un au centre.
import type { GraphFolder } from "@t3tools/contracts";
import { ArrowLeftRightIcon, ChevronDownIcon } from "lucide-react";
import { useEffect } from "react";

import { Button } from "../../components/ui/button";
import {
  Menu,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "../../components/ui/menu";
import { SharedTooltipTrigger } from "../../components/ui/shared-tooltip";
import { cn } from "../../lib/utils";
import { childFolder, pathInside } from "./graph";
import { folderName, loadFolders, useGraphStore, useLastSessionFolder } from "./graphStore";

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
  const sessionFolder = useLastSessionFolder();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- lit le disque
  useEffect(() => void loadFolders(top), [top]);
  const entries = tree ? listEntries(tree, top) : [];
  // Le centre lui-même, ou le projet qui le contient.
  const current = entries.findLast(({ folder }) => pathInside(folder, center) !== null);
  return (
    <nav
      aria-label="Projects"
      className="absolute top-2 left-2 flex max-w-[calc(100%-1rem)] items-center rounded-lg bg-background/85"
    >
      <Menu>
        <MenuTrigger
          openOnHover
          delay={80}
          closeDelay={150}
          render={<Button variant="ghost" size="sm" className="min-w-0 shrink" />}
        >
          <span className="truncate">{current?.name ?? folderName(center)}</span>
          <ChevronDownIcon className="size-3" />
        </MenuTrigger>
        <MenuPopup align="start">
          <MenuRadioGroup value={current?.folder}>
            {entries.map(({ folder, name, level }) => (
              <MenuRadioItem
                key={folder}
                value={folder}
                closeOnClick
                onClick={() => onOpen(folder)}
              >
                <span
                  className={cn("block truncate", level < 2 && "text-muted-foreground")}
                  style={{ paddingInlineStart: `${level * 0.75}rem` }}
                >
                  {name}
                </span>
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuPopup>
      </Menu>
      {sessionFolder !== null && pathInside(sessionFolder, center) !== "" ? (
        <SharedTooltipTrigger
          render={
            <Button
              variant="ghost-muted"
              size="icon-sm"
              aria-label={`Switch project: ${folderName(sessionFolder)}`}
              onClick={() => onOpen(sessionFolder)}
            />
          }
          label={`Switch project: ${folderName(sessionFolder)}`}
          side="bottom"
        >
          <ArrowLeftRightIcon className="size-3.5" />
        </SharedTooltipTrigger>
      ) : null}
    </nav>
  );
}
