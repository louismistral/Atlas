// [Atlas] A36 : la zone du globe des commandes. Le moteur (`engine.ts`) dessine et suit les gestes ; ici, l'en-tête,
// les textes et les boutons.
import type { GlobeData } from "@t3tools/contracts/atlas";
import { useNavigate } from "@tanstack/react-router";
import { ExternalLinkIcon, GlobeIcon, PanelLeftIcon } from "lucide-react";
import {
  type CSSProperties,
  type Dispatch,
  type SetStateAction,
  Suspense,
  use,
  useEffect,
  useRef,
  useState,
} from "react";
import { useStore } from "zustand";

import { FileSurfaceAction } from "../../components/files/fileSurfaceChrome";
import { Button } from "../../components/ui/button";
import { useSidebarMobile } from "../../components/ui/sidebar";
import { Spinner } from "../../components/ui/spinner";
import { toastManager } from "../../components/ui/toast";
import { ToggleGroup, ToggleGroupItem } from "../../components/ui/toggle-group";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../../components/WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../../components/WorkspacePageHeader";
import { isElectron } from "../../env";
import { useTheme } from "../../hooks/useTheme";
import { cn } from "../../lib/utils";
import { readLocalApi } from "../../localApi";
import { AtlasPaneButtons, InTopBar } from "../panes/paneActions";
import { createEngine, FULL_DATE, type GlobeEngine } from "./engine";
import { GlobeIsland } from "./GlobeIsland";
import { followGlobe, useGlobeData, useGlobeOptions } from "./globeStore";
import { loadWorld } from "./loadWorld";
import { formatDay, formatMeasure, formatMoney, MEASURES, sumsAt } from "./orders";
import { RULER_HEIGHT } from "./ruler";
import type { World } from "./world";

function useFollowGlobe() {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- relit les commandes tant que le globe est à l'écran
  useEffect(() => {
    const stop = new AbortController();
    void followGlobe(stop.signal);
    return () => stop.abort();
  }, []);
}

export default function AtlasGlobePane({ active }: { readonly active: boolean }) {
  useFollowGlobe();
  return (
    <section
      data-atlas="A36"
      aria-label="Globe"
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background"
    >
      {active ? (
        <InTopBar>
          <WorkspacePageHeader electron={isElectron}>
            <WorkspaceBreadcrumb ariaLabel="Globe breadcrumb" className="flex-1">
              <WorkspaceBreadcrumbItem current className="gap-2">
                <GlobeIcon className="size-4" />
                Globe
              </WorkspaceBreadcrumbItem>
            </WorkspaceBreadcrumb>
            <div
              className="flex items-center gap-1 [-webkit-app-region:no-drag]"
              data-workspace-titlebar-controls
            >
              <AtlasPaneButtons />
            </div>
          </WorkspacePageHeader>
        </InTopBar>
      ) : null}
      <GlobeBody />
    </section>
  );
}

function Message({
  children,
  onRetry,
}: {
  readonly children: string;
  readonly onRetry?: () => void;
}) {
  return (
    <div className="m-auto flex max-w-xs flex-col items-center gap-3 p-6 text-center text-sm text-muted-foreground">
      {children}
      {onRetry ? (
        <Button size="sm" variant="outline" onClick={onRetry}>
          Try again
        </Button>
      ) : null}
    </div>
  );
}
const Loading = () => (
  <div className="m-auto">
    <Spinner size="md" tone="muted" />
  </div>
);

function GlobeBody() {
  const { data, isLost } = useGlobeData();
  const [world, setWorld] = useState(loadWorld);
  if (data === null)
    return isLost ? <Message>The server of this computer did not answer.</Message> : <Loading />;
  if (data.problem === "off")
    return (
      <Message>
        No shop is connected. The globe reads the orders from Tracklog, with a key kept on this
        computer.
      </Message>
    );
  return (
    <Suspense fallback={<Loading />}>
      <LoadedGlobe loading={world} data={data} onRetry={() => setWorld(loadWorld())} />
    </Suspense>
  );
}
function LoadedGlobe(props: {
  readonly loading: ReturnType<typeof loadWorld>;
  readonly data: GlobeData;
  readonly onRetry: () => void;
}) {
  const world = use(props.loading);
  const [restarts, setRestarts] = useState(0);
  if (world === null) return <Message onRetry={props.onRetry}>The map could not be read.</Message>;
  return <Globe key={restarts} world={world} data={props.data} restart={setRestarts} />;
}

const RULER_FADE = "linear-gradient(90deg, transparent, black 28% 72%, transparent)";

/** La page d'une commande, dans le navigateur, où la boutique est connectée. */
const openOrder = (url: string) =>
  void readLocalApi()
    ?.shell.openExternal(url)
    .catch(() => toastManager.add({ type: "error", title: "Unable to open the order" }));

interface GlobeProps {
  readonly world: World;
  readonly data: GlobeData;
  readonly restart: Dispatch<SetStateAction<number>>;
}
/** Le moteur, le temps que le globe est à l'écran, et là où il dessine. `onTap` : voir `createEngine`. */
function useGlobeEngine({ world, data, restart }: GlobeProps, onTap: (() => void) | null = null) {
  const box = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const ruler = useRef<HTMLCanvasElement>(null);
  const news = useRef<HTMLDivElement>(null);
  const [engine, setEngine] = useState<GlobeEngine | null>();
  const options = useGlobeOptions();
  useTheme();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- le moteur vit hors de React, le temps que le panneau est là
  useEffect(() => {
    const made = createEngine(
      world,
      {
        box: box.current!,
        stage: stage.current!,
        // Le petit globe n'a pas de règle : la sienne n'est pas dans la page.
        ruler: ruler.current ?? document.createElement("canvas"),
        news: news.current!,
      },
      () => restart((count) => count + 1),
      openOrder,
      onTap,
    );
    setEngine(made);
    return () => made?.dispose();
  }, [world, restart, onTap]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- donne au moteur les réglages
  useEffect(() => engine?.setOptions(options), [engine, options]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- donne au moteur les commandes
  useEffect(() => engine?.setData(data), [engine, data]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- le canvas ne suit pas les couleurs du thème : il se redessine
  useEffect(() => engine?.wake());
  return { box, stage, ruler, news, engine };
}

function Globe(props: GlobeProps) {
  const { data } = props;
  const { box, stage, ruler, news, engine } = useGlobeEngine(props);
  if (engine === null) return <Message>This computer cannot draw the globe (WebGL2).</Message>;
  return (
    <div
      ref={box}
      className="@container relative isolate min-h-0 flex-1 overflow-hidden text-foreground select-none"
      style={{ "--globe-near": 0, "--globe-ui": 0 } as CSSProperties}
    >
      <div ref={stage} className="absolute inset-0" />
      <div style={{ opacity: "var(--globe-ui)" }}>
        <div className="pointer-events-none absolute inset-x-0 top-0 pt-2 *:pointer-events-auto">
          {engine ? <DateLine engine={engine} /> : null}
          <canvas
            ref={ruler}
            tabIndex={0}
            role="slider"
            aria-label="Date"
            className="mt-1 block w-full cursor-ew-resize touch-none rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            style={{ height: RULER_HEIGHT, maskImage: RULER_FADE }}
          />
          {engine ? <Figures engine={engine} /> : null}
        </div>
        {engine ? (
          <>
            <Scale engine={engine} />
            <GlobeIsland engine={engine} shops={data.shops} />
          </>
        ) : null}
        <a
          href="https://www.geonames.org"
          target="_blank"
          rel="noreferrer"
          className="absolute bottom-3 left-3 hidden text-3xs text-muted-foreground/60 hover:text-foreground @5xl:block"
        >
          Places: GeoNames, CC BY 4.0
        </a>
      </div>
      <div
        ref={news}
        role="status"
        className="dropdown-glass pointer-events-none absolute top-0 left-0 rounded-lg px-2.5 py-1.5 text-xs whitespace-nowrap opacity-0 shadow-lg/10 transition-opacity"
      >
        {engine ? <News engine={engine} /> : null}
      </div>
      {engine ? <Hint engine={engine} /> : null}
    </div>
  );
}

/** Le globe seul, dans la barre des sessions. Un clic montre le bouton qui le rend à sa zone. */
export function MiniGlobe() {
  const { data } = useGlobeData();
  const [world] = useState(loadWorld);
  useFollowGlobe();
  if (data === null || data.problem === "off") return null;
  return <LoadedMini loading={world} data={data} />;
}
function LoadedMini(props: {
  readonly loading: ReturnType<typeof loadWorld>;
  readonly data: GlobeData;
}) {
  const world = use(props.loading);
  const [restarts, setRestarts] = useState(0);
  if (world === null) return null;
  return <Mini key={restarts} world={world} data={props.data} restart={setRestarts} />;
}
function Mini(props: GlobeProps) {
  const [isAsked, setIsAsked] = useState(false);
  const [toggle] = useState(() => () => setIsAsked((asked) => !asked));
  const { box, stage, news, engine } = useGlobeEngine(props, toggle);
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  return (
    <div
      ref={box}
      className="relative isolate size-full overflow-hidden text-foreground select-none"
      onPointerLeave={(event) => {
        // Un doigt « sort » dès qu'il se lève.
        if (event.pointerType === "mouse") setIsAsked(false);
      }}
    >
      <div ref={stage} className="absolute inset-0" />
      <div
        ref={news}
        role="status"
        className="pointer-events-none absolute inset-x-0 bottom-0 text-center text-2xs opacity-0 transition-opacity *:block *:truncate"
      >
        {engine ? <News engine={engine} /> : null}
      </div>
      <div
        className={cn(
          "absolute top-1 right-1 transition-opacity focus-within:opacity-100",
          !isAsked && "pointer-events-none opacity-0",
        )}
      >
        <FileSurfaceAction
          label="Move the globe back to its panel"
          onPress={() => {
            if (isMobile) setOpenMobile(false);
            void navigate({ to: "/globe" });
          }}
        >
          <PanelLeftIcon className="size-3.5" />
        </FileSurfaceAction>
      </div>
    </div>
  );
}

interface WithEngine {
  readonly engine: GlobeEngine;
}
function DateLine({ engine }: WithEngine) {
  const day = useStore(engine.view, (view) => view.day);
  return (
    <output className="pointer-events-none! block text-center text-sm font-medium tabular-nums">
      {formatDay(day, FULL_DATE)}
    </output>
  );
}

const PERIODS = [
  { value: "day", label: "Per day" },
  { value: "total", label: "Total" },
] as const;
function Figures({ engine }: WithEngine) {
  const { day, days, isLive } = useStore(engine.view);
  const { measure, isTotal } = useGlobeOptions();
  const sums = sumsAt(days, day, isTotal);
  return (
    <div className="pointer-events-none! flex flex-wrap items-end justify-between gap-x-3 gap-y-1 px-2 pt-1.5 *:pointer-events-auto">
      <div role="group" aria-label="What the chart shows" className="flex gap-0.5">
        {MEASURES.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            aria-pressed={measure === id}
            onClick={() => useGlobeOptions.setState({ measure: id })}
            className={cn(
              "cursor-pointer rounded-lg px-2.5 py-1 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
              measure === id
                ? "bg-foreground/7 text-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <span className="block text-2xs">{label}</span>
            <span className="block text-sm font-medium tabular-nums">
              {formatMeasure(id, sums[id])}
            </span>
          </button>
        ))}
      </div>
      <div className="flex items-center gap-1.5 pb-1">
        {isLive ? null : (
          <Button size="compact" variant="ghost-muted" onClick={() => engine.today()}>
            Today
          </Button>
        )}
        <ToggleGroup
          aria-label="One day or everything until then"
          value={[isTotal ? "total" : "day"]}
          onValueChange={([value]) => {
            if (value) useGlobeOptions.setState({ isTotal: value === "total" });
          }}
        >
          {PERIODS.map(({ value, label }) => (
            <ToggleGroupItem key={value} value={value}>
              {label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
    </div>
  );
}

/** L'échelle des couleurs : combien de commandes, de zéro à la zone qui en a le plus. */
function Scale({ engine }: WithEngine) {
  const { most, share } = useStore(engine.view);
  if (most.count === 0) return null;
  return (
    <div
      className="pointer-events-none absolute top-1/2 right-2 flex gap-2 rounded-xl px-2.5 py-3 text-2xs text-muted-foreground tabular-nums"
      style={{
        background: "color-mix(in srgb, var(--popover) calc(var(--globe-near) * 72%), transparent)",
      }}
    >
      <div className="flex h-37 flex-col justify-between text-end leading-none">
        <div>
          <span className="font-medium text-foreground">{most.count.toLocaleString("en-US")}</span>
          <span className="mt-1 hidden max-w-24 leading-tight @2xl:block">{most.name}</span>
        </div>
        {most.count > 2 ? <span>{Math.round(most.count / 2)}</span> : null}
        <span>0</span>
      </div>
      <div
        className="relative h-37 w-2 rounded-full ring-1 ring-foreground/12 ring-inset"
        style={{ background: most.colors }}
      >
        {share === null ? null : (
          <span
            className="absolute -inset-x-0.5 h-0.5 rounded-full bg-foreground"
            style={{ bottom: `calc(${share * 100}% - 1px)` }}
          />
        )}
      </div>
    </div>
  );
}

function News({ engine }: WithEngine) {
  const news = useStore(engine.view, (view) => view.news);
  if (news === null) return null;
  return (
    <>
      <span className="font-medium">{news.place}</span>
      <span className="block text-muted-foreground tabular-nums">
        {news.shop} · {formatMoney(news.value)}
      </span>
    </>
  );
}

function Hint({ engine }: WithEngine) {
  const hint = useStore(engine.view, (view) => view.hint);
  if (hint === null) return null;
  const { title, lines, action, x, y, isLeft, isAbove } = hint;
  const along = isLeft ? `calc(${x - 14}px - 100%)` : `${x + 14}px`;
  const down = isAbove ? `calc(${y - 12}px - 100%)` : `${y + 16}px`;
  return (
    <div
      className="dropdown-glass pointer-events-none absolute top-0 left-0 rounded-lg px-2.5 py-1.5 text-xs whitespace-nowrap shadow-lg/10"
      style={{ transform: `translate(${along}, ${down})` }}
    >
      <span className="font-medium">{title}</span>
      {lines.map((line) => (
        <span key={line} className="block text-muted-foreground tabular-nums">
          {line}
        </span>
      ))}
      {action === null ? null : (
        <span className="mt-1 flex items-center gap-1 font-medium">
          <ExternalLinkIcon className="size-3" />
          {action}
        </span>
      )}
    </div>
  );
}
