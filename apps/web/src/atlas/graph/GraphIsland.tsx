// [Atlas] A35 : la barre flottante du graphe, en bas au centre : ce qui place les fichiers, les filtres, l'affichage
// et le cadrage. Un seul type de contrôle par besoin : segments pour un choix, coches pour plusieurs, interrupteur
// pour oui ou non, curseur pour un nombre, icône pour une action.
import {
  ContrastIcon,
  FolderClockIcon,
  FolderGit2Icon,
  FolderTreeIcon,
  HistoryIcon,
  Link2Icon,
  ListFilterIcon,
  MaximizeIcon,
  MessageSquareTextIcon,
  PaletteIcon,
  PauseIcon,
  PlayIcon,
  ShapesIcon,
  SlidersHorizontalIcon,
  TriangleAlertIcon,
} from "lucide-react";
import type { GraphThreadEntry } from "@t3tools/contracts/atlas";
import { type ReactNode, useRef, useState } from "react";

import { FileSurfaceAction } from "../../components/files/fileSurfaceChrome";
import { Button } from "../../components/ui/button";
import {
  Menu,
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuItemDetail,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../../components/ui/menu";
import { Popover, PopoverPopup, PopoverTrigger } from "../../components/ui/popover";
import { SharedTooltipTrigger } from "../../components/ui/shared-tooltip";
import { Switch } from "../../components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "../../components/ui/toggle-group";
import { cn } from "../../lib/utils";
import { Slider } from "../Slider";
import {
  FAMILY_COLORS,
  GRAPH_DIVISIONS,
  GRAPH_FAMILIES,
  GRAPH_PLACES,
  type GraphFamily,
  type GraphFile,
  type GraphPlace,
} from "./families";
import {
  deepestLevel,
  DEFAULT_GRAPH_FILTERS,
  DIAL_LIMITS,
  filterCounts,
  GRAPH_LIMITS,
  type GraphFilters,
  isExtensionOn,
  NOTION_KINDS,
  notionKind,
  soloFilter,
  toggled,
  toggleDivision,
  toggleFamily,
} from "./graph";
import {
  type GraphPane,
  loadGraph,
  setGraphCamera,
  setGraphFilters,
  updateGraphView,
  useGraphView,
} from "./graphStore";
import type { GraphData } from "./links";
import { GRAPH_LOOKS, type GraphLookId, isFolderLook, isSpaceLook } from "./looks/looks";
import { NotionDatabaseIcon, NotionPageIcon } from "./notionIcons";
import type { GraphForces } from "./simulation";
import { filesRead } from "./thread";
import { togglePlay, useGraphTimes } from "./time";

const PLACE_ICONS: Record<GraphPlace, typeof FolderClockIcon> = {
  temp: FolderClockIcon,
  repos: FolderGit2Icon,
};
const MODES = [
  { value: "folders", label: "By folder", Icon: FolderTreeIcon },
  { value: "links", label: "By link", Icon: Link2Icon },
  { value: "thread", label: "By thread", Icon: MessageSquareTextIcon },
] as const;
const COLORS = [
  { value: "type", label: "Color by type", Icon: ShapesIcon },
  { value: "age", label: "Color by age", Icon: HistoryIcon },
] as const;
const THREAD_COLORS = [
  { value: "type", label: "Color by type", Icon: ShapesIcon },
  { value: "mono", label: "Monochrome", Icon: ContrastIcon },
] as const;
const DIRECTIONS = [
  {
    value: "links",
    label: "Links",
    hint: "Everything you reach from the center by following links",
  },
  { value: "backlinks", label: "Backlinks", hint: "Everything that leads to the center" },
  { value: "both", label: "Both", hint: "Every link" },
] as const;
const LIMITS = [
  { id: "depth", label: "Depth", hint: "How many levels are open", off: "All" },
  {
    id: "bundle",
    label: "Group above",
    hint: "Folders with more items than this show a +N bubble",
    off: "Off",
  },
] as const;
const percent = (value: number) => `${Math.round(value * 100)}%`;
/** La roue de By folder. */
const DIAL = [
  {
    id: "gap",
    label: "Ring spacing",
    hint: "The most space between two circles. Shift+scroll in the graph changes it too",
    show: String,
  },
  {
    id: "text",
    label: "Text size",
    hint: "Names grow from there as you zoom in. Alt+scroll in the graph changes it too",
    show: String,
  },
  {
    id: "even",
    label: "Equal shares",
    hint: "0%: a folder's slice follows its number of files. 100%: all slices are equal",
    show: percent,
  },
] as const;
const SHOWN = [
  { id: "showFolders", label: "Show folders" },
  { id: "showLinks", label: "Show links" },
] as const;
/** Les mêmes réglages qu'Obsidian, avec les mêmes bornes. */
const FORCES: ReadonlyArray<{
  id: keyof GraphForces;
  label: string;
  min: number;
  max: number;
  step: number;
}> = [
  { id: "center", label: "Center force", min: 0, max: 1, step: 0.05 },
  { id: "repel", label: "Repel force", min: 0, max: 20, step: 1 },
  { id: "link", label: "Link force", min: 0, max: 1, step: 0.05 },
  { id: "distance", label: "Link distance", min: 30, max: 500, step: 10 },
];

const number = (value: number) => value.toLocaleString("en-US");

const Gap = () => <span className="mx-0.5 h-4 w-px bg-border" />;
const Choices = (props: { readonly of: typeof MODES | typeof COLORS | typeof THREAD_COLORS }) =>
  props.of.map(({ value, label, Icon }) => (
    <SharedTooltipTrigger
      key={value}
      render={<ToggleGroupItem value={value} aria-label={label} />}
      label={label}
    >
      <Icon className="size-3.5" />
    </SharedTooltipTrigger>
  ));

interface OneMenu {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}
interface MenuProps {
  readonly pane: GraphPane;
  readonly scan: GraphData;
  readonly menu: OneMenu;
}

export function GraphIsland({
  pane,
  scan,
  failed,
  entries,
}: {
  readonly pane: GraphPane;
  readonly scan: GraphData;
  /** By thread : ce que la session a lu ; null dans les autres graphes. */
  readonly entries: ReadonlyArray<GraphThreadEntry> | null;
  /** La dernière relecture a échoué. */
  readonly failed: boolean;
}) {
  const view = useGraphView(pane);
  // Une session n'a ni âge, ni date, ni cadrage : seulement ses fichiers à filtrer, en couleur ou non.
  const isThread = view.mode === "thread" && !view.look;
  const isPlaying = useGraphTimes((times) => times[pane.id]?.isPlaying === true);
  const [opened, setOpened] = useState<"look" | "filter" | "display" | null>(null);
  const menu = (id: "look" | "filter" | "display"): OneMenu => ({
    open: opened === id,
    onOpenChange: (open) => setOpened((last) => (open ? id : last === id ? null : last)),
  });
  const problems = [
    failed && "Could not reread the folder: this is the last version read.",
    scan.truncated && "Folder too large: part of it is not shown.",
    scan.unreadable > 0 && `${number(scan.unreadable)} folders could not be read.`,
  ].filter((problem) => problem !== false);
  return (
    <div
      role="toolbar"
      aria-label="Graph settings"
      className={cn(
        "dropdown-glass absolute inset-x-2 bottom-3 mx-auto flex w-fit flex-wrap items-center justify-center gap-1 rounded-xl p-1 shadow-lg/10",
        // Devant l'ombre du menu ouvert, qui l'effacerait ; et un clic suffit pour passer à l'autre menu.
        opened !== null && "z-[131]",
      )}
    >
      {isThread ? null : (
        <>
          <FileSurfaceAction
            label={isPlaying ? "Pause" : "Play the days"}
            onPress={() => togglePlay(pane.id)}
          >
            {isPlaying ? <PauseIcon className="size-3.5" /> : <PlayIcon className="size-3.5" />}
          </FileSurfaceAction>
          <Gap />
        </>
      )}
      <ToggleGroup
        aria-label="What places the files"
        value={view.look ? [] : [view.mode]}
        onValueChange={([value]) => {
          const mode = MODES.find((entry) => entry.value === value)?.value;
          if (!mode) return;
          if (view.look) setGraphCamera(pane, null);
          setGraphFilters(pane, { mode, look: null });
        }}
      >
        <Choices of={MODES} />
      </ToggleGroup>
      <LookMenu pane={pane} menu={menu("look")} />
      <Gap />
      {isThread ? (
        <>
          <ToggleGroup
            aria-label="What colors the files"
            value={[view.mono ? "mono" : "type"]}
            onValueChange={([value]) => {
              if (value) setGraphFilters(pane, { mono: value === "mono" });
            }}
          >
            <Choices of={THREAD_COLORS} />
          </ToggleGroup>
          <ThreadFilter pane={pane} entries={entries ?? []} menu={menu("filter")} />
        </>
      ) : (
        <>
          <ToggleGroup
            aria-label="What colors the files"
            value={[view.color]}
            onValueChange={([value]) => {
              const color = COLORS.find((entry) => entry.value === value)?.value;
              if (color) setGraphFilters(pane, { color });
            }}
          >
            <Choices of={COLORS} />
          </ToggleGroup>
          <ScanFilter pane={pane} scan={scan} menu={menu("filter")} />
          {view.look && !isFolderLook(view.look) ? null : (
            <DisplayPopover pane={pane} scan={scan} menu={menu("display")} />
          )}
          <FileSurfaceAction
            label="Show the whole graph"
            onPress={() => setGraphCamera(pane, null)}
          >
            <MaximizeIcon className="size-3.5" />
          </FileSurfaceAction>
        </>
      )}
      {problems.length > 0 ? (
        <SharedTooltipTrigger
          render={
            <Button
              variant="ghost-warning"
              size="icon-sm"
              aria-label={`${problems.join(" ")} Try again`}
              onClick={() => void loadGraph(pane.folder)}
            />
          }
          label={`${problems.join(" ")} Click to try again.`}
        >
          <TriangleAlertIcon className="size-3.5" />
        </SharedTooltipTrigger>
      ) : null}
    </div>
  );
}

/** Les anciens By folder, les styles à plat, ceux de l'espace. */
const groupOf = (look: GraphLookId) =>
  isFolderLook(look) ? "folders" : isSpaceLook(look) ? "space" : "flat";
/** D'autres façons d'afficher les mêmes fichiers ; By folder et By link en sortent. */
function LookMenu({ pane, menu }: Omit<MenuProps, "scan">) {
  const { look } = useGraphView(pane);
  const label = GRAPH_LOOKS.find(({ id }) => id === look)?.label;
  return (
    <Menu {...menu}>
      <SharedTooltipTrigger
        render={
          <MenuTrigger
            render={
              <Button
                variant={label ? "secondary" : "ghost-muted"}
                size={label ? "sm" : "icon-sm"}
                aria-label={label ? `Style: ${label}` : "Style"}
              />
            }
          />
        }
        label="Style"
      >
        <PaletteIcon className="size-3.5" />
        {label}
      </SharedTooltipTrigger>
      <MenuPopup side="top" sideOffset={8}>
        <MenuRadioGroup value={look ?? null}>
          {GRAPH_LOOKS.map(({ id, mode, label: name, hint }, index) => [
            index > 0 && groupOf(id) !== groupOf(GRAPH_LOOKS[index - 1]!.id) ? (
              <MenuSeparator key="group" />
            ) : null,
            <SharedTooltipTrigger
              key={id}
              side="right"
              sideOffset={10}
              label={<span className="block max-w-60">{hint}</span>}
              render={
                <MenuRadioItem
                  value={id}
                  closeOnClick
                  onClick={() => {
                    // Chaque style a sa propre étendue : le cadrage repart de zéro.
                    setGraphCamera(pane, null);
                    setGraphFilters(pane, { look: id, mode });
                  }}
                />
              }
            >
              {name}
            </SharedTooltipTrigger>,
          ])}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}

function FilterRow(props: {
  readonly checked: boolean;
  /** `alone` : Ctrl+clic, pour ne garder que lui. */
  readonly onToggle: (alone: boolean) => void;
  readonly count: number;
  readonly nested?: boolean;
  readonly swatch?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <MenuCheckboxItem
      checked={props.checked}
      onCheckedChange={(_, { event }) =>
        props.onToggle("ctrlKey" in event && Boolean(event.ctrlKey || event.metaKey))
      }
    >
      <span className={cn("flex items-center gap-2", props.nested && "ps-8 text-muted-foreground")}>
        {props.swatch}
        {props.children}
        <MenuItemDetail>{number(props.count)}</MenuItemDetail>
      </span>
    </MenuCheckboxItem>
  );
}
const Swatch = ({ family }: { readonly family: GraphFamily }) => (
  <span
    aria-hidden
    className={cn("size-2 shrink-0 rounded-full bg-current", FAMILY_COLORS[family])}
  />
);

function ScanFilter({ pane, scan, menu }: MenuProps) {
  const view = useGraphView(pane);
  const byLinks = view.mode === "links";
  /** Web montre aussi, autour, les fichiers sans lien. */
  const linked = view.look === "web" ? new Map([...scan.files, ...scan.linked]) : scan.linked;
  // Tokens ne montre que des markdown.
  const pages = byLinks && view.look !== "tokens" ? Object.values(scan.links.notion) : [];
  return (
    <FilterMenu
      menu={menu}
      view={view}
      files={byLinks ? linked : scan.files}
      total={scan.files.size}
      onChange={(change) => setGraphFilters(pane, change)}
      notion={{
        counts: NOTION_KINDS.map(
          ({ id }) => pages.filter((page) => notionKind(page) === id).length,
        ),
        shown: view.notion,
        onChange: (notion) => setGraphFilters(pane, { notion }),
      }}
    />
  );
}
function ThreadFilter(props: {
  readonly pane: GraphPane;
  readonly entries: ReadonlyArray<GraphThreadEntry>;
  readonly menu: OneMenu;
}) {
  const { pane, entries, menu } = props;
  const { thread } = useGraphView(pane);
  const files = filesRead(entries);
  return (
    <FilterMenu
      menu={menu}
      view={thread}
      files={files}
      total={files.size}
      onChange={(change) => setGraphFilters(pane, { thread: { ...thread, ...change } })}
    />
  );
}

interface FilterMenuProps {
  readonly menu: OneMenu;
  readonly view: GraphFilters["thread"];
  readonly files: ReadonlyMap<string, GraphFile>;
  readonly total: number;
  readonly onChange: (change: Partial<GraphFilters["thread"]>) => void;
  readonly notion?: {
    /** Dans l'ordre de `NOTION_KINDS`. */
    readonly counts: ReadonlyArray<number>;
    readonly shown: GraphFilters["notion"];
    readonly onChange: (shown: GraphFilters["notion"]) => void;
  };
}

/** Compte les fichiers ici : seulement quand eux ou un filtre changent, pas à chaque clic dans le graphe. */
function FilterMenu(props: FilterMenuProps) {
  const { files } = props;
  const { families, hiddenDivisions, hiddenExtensions, onlyExtensions, places } = props.view;
  const counts = filterCounts(files.values(), {
    families,
    hiddenDivisions,
    hiddenExtensions,
    onlyExtensions,
    places,
  });
  return <FilterList {...props} counts={counts} />;
}

function FilterList(props: FilterMenuProps & { readonly counts: ReturnType<typeof filterCounts> }) {
  const { menu, view, counts, total, onChange: setFilters, notion } = props;
  // Un type sans aucun fichier ici n'encombre pas la liste.
  const families = GRAPH_FAMILIES.filter(({ id }) => counts.families.has(id));
  // Seule dans sa famille, une division dirait deux fois la même chose, sauf éteinte : il faut pouvoir la rallumer.
  const present = GRAPH_DIVISIONS.filter(({ id }) => counts.divisions.has(id));
  const divisions = present.filter(
    ({ id, family }) =>
      view.hiddenDivisions.includes(id) ||
      present.some((other) => other.family === family && other.id !== id),
  );
  const isDivisionOn = ({ id, family }: (typeof divisions)[number]) =>
    view.families.includes(family) && !view.hiddenDivisions.includes(id);
  const litDivisions = divisions.filter(isDivisionOn).map(({ id }) => id);
  const { extensions } = counts;
  const litExtensions = extensions
    .map(({ extension }) => extension)
    .filter((extension) => isExtensionOn(extension, view));
  const lit = families.filter(({ id }) => view.families.includes(id));

  /** Un clic bascule un filtre, un Ctrl+clic l'isole. */
  const onToggle =
    (
      target: Parameters<typeof soloFilter>[1],
      among: ReadonlyArray<string>,
      toggle: () => Partial<GraphFilters["thread"]>,
    ) =>
    (alone: boolean) =>
      setFilters(alone ? soloFilter(view, target, among) : { before: null, ...toggle() });
  const notionPages = notion?.counts.reduce((sum, count) => sum + count, 0) ?? 0;

  return (
    <Menu {...menu}>
      <SharedTooltipTrigger
        render={
          <MenuTrigger
            render={
              <Button
                variant="ghost-muted"
                size="sm"
                aria-label={`Filter: ${lit.map(({ label }) => label).join(", ") || "nothing shown"}`}
              />
            }
          />
        }
        label="Filter"
      >
        <ListFilterIcon className="size-3.5" />
        <span className="flex items-center gap-1">
          {lit.map(({ id }) => (
            <Swatch key={id} family={id} />
          ))}
        </span>
      </SharedTooltipTrigger>
      <MenuPopup side="top" sideOffset={8} className="w-60">
        {families.map(({ id, label }) => [
          <FilterRow
            key={id}
            checked={view.families.includes(id)}
            onToggle={onToggle({ row: "families", id }, view.families, () =>
              toggleFamily(view, id),
            )}
            count={counts.families.get(id) ?? 0}
            swatch={<Swatch family={id} />}
          >
            {label}
          </FilterRow>,
          ...divisions
            .filter(({ family }) => family === id)
            .map((division) => (
              <FilterRow
                key={division.id}
                nested
                checked={isDivisionOn(division)}
                onToggle={onToggle({ row: "divisions", id: division.id }, litDivisions, () =>
                  toggleDivision(view, division.id),
                )}
                count={counts.divisions.get(division.id) ?? 0}
              >
                {division.label}
              </FilterRow>
            )),
        ])}
        {extensions.length > 0 ? (
          <MenuSub>
            <MenuSubTrigger inset>
              Extensions
              <MenuItemDetail>
                {litExtensions.length === extensions.length
                  ? "All"
                  : `${litExtensions.length} of ${extensions.length}`}
              </MenuItemDetail>
            </MenuSubTrigger>
            <MenuSubPopup className="w-52">
              {extensions.map(({ extension, family, count }) => (
                <FilterRow
                  key={extension}
                  checked={isExtensionOn(extension, view)}
                  onToggle={onToggle({ row: "extensions", id: extension }, litExtensions, () =>
                    view.onlyExtensions
                      ? { onlyExtensions: toggled(view.onlyExtensions, extension) }
                      : { hiddenExtensions: toggled(view.hiddenExtensions, extension) },
                  )}
                  count={count}
                  swatch={<Swatch family={family} />}
                >
                  <span className="truncate font-mono text-xs">{extension || "no extension"}</span>
                </FilterRow>
              ))}
            </MenuSubPopup>
          </MenuSub>
        ) : null}
        {notionPages > 0 || counts.places.size > 0 ? <MenuSeparator /> : null}
        {notion && notionPages > 0 ? (
          <>
            <FilterRow
              checked={notion.shown.length > 0}
              onToggle={() =>
                notion.onChange(notion.shown.length > 0 ? [] : NOTION_KINDS.map(({ id }) => id))
              }
              count={notionPages}
              swatch={<NotionPageIcon />}
            >
              Notion
            </FilterRow>
            {NOTION_KINDS.map(({ id, label }, index) => (
              <FilterRow
                key={id}
                nested
                checked={notion.shown.includes(id)}
                onToggle={(alone) =>
                  notion.onChange(
                    // Ctrl+clic encore sur la seule allumée rallume l'autre.
                    alone && notion.shown.length === 1 && notion.shown[0] === id
                      ? NOTION_KINDS.map((kind) => kind.id)
                      : alone
                        ? [id]
                        : toggled(notion.shown, id),
                  )
                }
                count={notion.counts[index]!}
                swatch={id === "databases" ? <NotionDatabaseIcon /> : <NotionPageIcon />}
              >
                {label}
              </FilterRow>
            ))}
          </>
        ) : null}
        {GRAPH_PLACES.filter(({ id }) => counts.places.has(id)).map(({ id, label }) => {
          const Icon = PLACE_ICONS[id];
          return (
            <FilterRow
              key={id}
              checked={view.places.includes(id)}
              onToggle={() => setFilters({ places: toggled(view.places, id) })}
              count={counts.places.get(id) ?? 0}
              swatch={<Icon className="size-3.5 text-muted-foreground" />}
            >
              {label}
            </FilterRow>
          );
        })}
        <MenuSeparator />
        <MenuGroup>
          <MenuGroupLabel>
            <span className="flex pe-2">
              All files
              <MenuItemDetail>{number(total)}</MenuItemDetail>
            </span>
          </MenuGroupLabel>
        </MenuGroup>
        <MenuSeparator />
        <MenuGroup>
          <MenuGroupLabel>Ctrl+click to show only one</MenuGroupLabel>
        </MenuGroup>
      </MenuPopup>
    </Menu>
  );
}

/** Nom, curseur, valeur, interrupteur : les colonnes restent alignées d'une ligne à l'autre. */
export const SETTING = "grid h-7 items-center gap-2 text-xs";
export const SettingValue = ({ children }: { readonly children: ReactNode }) => (
  <span className="text-end text-muted-foreground tabular-nums">{children}</span>
);

function DisplayPopover({ pane, scan, menu }: MenuProps) {
  const view = useGraphView(pane);
  const byLinks = view.mode === "links";
  const { families, hiddenDivisions, hiddenExtensions, onlyExtensions, places } = view;
  const deepest = deepestLevel(scan.files, {
    families,
    hiddenDivisions,
    hiddenExtensions,
    onlyExtensions,
    places,
  });
  /** Les limites qu'un interrupteur a enlevées : le rallumer les remet. */
  const removed = useRef<Pick<GraphFilters, "depth" | "bundle">>(DEFAULT_GRAPH_FILTERS);
  const setLimit = (id: (typeof LIMITS)[number]["id"], value: number) => {
    // Changer le seuil replie aussi les bulles dépliées à la main.
    if (id === "bundle") updateGraphView(pane, { expanded: [] });
    setGraphFilters(pane, { [id]: value });
  };
  const notes = [
    scan.links.broken > 0 &&
      (byLinks || view.showLinks) &&
      `${number(scan.links.broken)} links lead to no file`,
    scan.hidden.length > 0 && `Not shown: ${scan.hidden.join(", ")}`,
  ].filter((note) => note !== false);
  return (
    <Popover modal {...menu}>
      <SharedTooltipTrigger
        render={
          <PopoverTrigger
            render={<Button variant="ghost-muted" size="icon-sm" aria-label="Display" />}
          />
        }
        label="Display"
      >
        <SlidersHorizontalIcon className="size-3.5" />
      </SharedTooltipTrigger>
      <PopoverPopup side="top" sideOffset={8} width="md" padding="compact" aria-label="Display">
        <div className="flex flex-col gap-1">
          {byLinks
            ? null
            : LIMITS.map(({ id, label, hint, off }) => {
                const { none } = GRAPH_LIMITS[id];
                const max = id === "depth" ? deepest : GRAPH_LIMITS.bundle.max;
                const isOn = view[id] < none;
                const value = Math.min(view[id], max);
                return (
                  <div key={id} className={cn(SETTING, "grid-cols-[5.5rem_1fr_1.75rem_auto]")}>
                    <SharedTooltipTrigger render={<span />} label={hint}>
                      {label}
                    </SharedTooltipTrigger>
                    {isOn ? (
                      <Slider
                        label={label}
                        value={value}
                        min={1}
                        max={max}
                        step={1}
                        onChange={(value) => setLimit(id, value)}
                      />
                    ) : (
                      <span />
                    )}
                    <SettingValue>{isOn ? value : off}</SettingValue>
                    <Switch
                      size="sm"
                      aria-label={`Limit: ${label}`}
                      checked={isOn}
                      onCheckedChange={(on) => {
                        if (!on) removed.current = { ...removed.current, [id]: view[id] };
                        setLimit(id, on ? removed.current[id] : none);
                      }}
                    />
                  </div>
                );
              })}
          {byLinks || view.look
            ? null
            : DIAL.map(({ id, label, hint, show }) => (
                <div key={id} className={cn(SETTING, "grid-cols-[5.5rem_1fr_2.25rem]")}>
                  <SharedTooltipTrigger render={<span />} label={hint}>
                    {label}
                  </SharedTooltipTrigger>
                  <Slider
                    label={label}
                    value={view[id]}
                    {...DIAL_LIMITS[id]}
                    onChange={(value) => setGraphFilters(pane, { [id]: value })}
                  />
                  <SettingValue>{show(view[id])}</SettingValue>
                </div>
              ))}
          {byLinks
            ? null
            : SHOWN.map(({ id, label }) => (
                <div key={id} className={cn(SETTING, "grid-cols-[1fr_auto]")}>
                  {label}
                  <Switch
                    size="sm"
                    aria-label={label}
                    checked={view[id]}
                    onCheckedChange={(on) => setGraphFilters(pane, { [id]: on })}
                  />
                </div>
              ))}
          {byLinks || view.showLinks ? (
            <ToggleGroup
              aria-label="Links shown"
              className="my-0.5 w-full *:flex-1"
              value={[view.direction]}
              onValueChange={([value]) => {
                const direction = DIRECTIONS.find((entry) => entry.value === value)?.value;
                if (direction) setGraphFilters(pane, { direction });
              }}
            >
              {DIRECTIONS.map(({ value, label, hint }) => (
                <SharedTooltipTrigger
                  key={value}
                  render={<ToggleGroupItem value={value} />}
                  label={hint}
                >
                  {label}
                </SharedTooltipTrigger>
              ))}
            </ToggleGroup>
          ) : null}
          {byLinks
            ? FORCES.map(({ id, label, ...range }) => (
                <div key={id} className={cn(SETTING, "grid-cols-[5.5rem_1fr_1.75rem]")}>
                  {label}
                  <Slider
                    label={label}
                    value={view.forces[id]}
                    {...range}
                    onChange={(value) =>
                      setGraphFilters(pane, { forces: { ...view.forces, [id]: value } })
                    }
                  />
                  <SettingValue>{view.forces[id]}</SettingValue>
                </div>
              ))
            : null}
          {notes.map((note) => (
            <p key={note} className="py-0.5 text-2xs text-muted-foreground">
              {note}
            </p>
          ))}
        </div>
      </PopoverPopup>
    </Popover>
  );
}
