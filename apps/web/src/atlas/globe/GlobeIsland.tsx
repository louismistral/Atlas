// [Atlas] A36 : la barre flottante du globe, comme celle du graphe : lecture, détail, boutiques, rotation, relecture,
// cadrage.
import type { GlobeShop } from "@t3tools/contracts/atlas";
import {
  MaximizeIcon,
  PanelLeftIcon,
  PauseIcon,
  PlayIcon,
  RefreshCwIcon,
  Rotate3dIcon,
  SlidersHorizontalIcon,
  TriangleAlertIcon,
  Volume2Icon,
  VolumeXIcon,
} from "lucide-react";
import { useMessages } from "gt-react";
import { use } from "react";
import { useStore } from "zustand";

import { FileSurfaceAction } from "../../components/files/fileSurfaceChrome";
import { Button } from "../../components/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../../components/ui/popover";
import { SharedTooltipTrigger } from "../../components/ui/shared-tooltip";
import { Spinner } from "../../components/ui/spinner";
import { Switch } from "../../components/ui/switch";
import { Toggle } from "../../components/ui/toggle";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import { cn } from "../../lib/utils";
import { SETTING, SettingValue } from "../graph/GraphIsland";
import { PaneActionsContext } from "../panes/paneActions";
import { Slider } from "../Slider";
import { detailName, DETAILS, type GlobeEngine, HIGHEST_BAR } from "./engine";
import { checkGlobe, useGlobeData, useGlobeOptions } from "./globeStore";
import { FADES, toggleShop } from "./orders";

const Gap = () => <span className="mx-0.5 h-4 w-px bg-border" />;

export function GlobeIsland({
  engine,
  shops,
}: {
  readonly engine: GlobeEngine;
  readonly shops: ReadonlyArray<GlobeShop>;
}) {
  const { isPlaying, detail, isAuto } = useStore(engine.view);
  const { hiddenShops, isSpinning, isSoundOn } = useGlobeOptions();
  const panes = use(PaneActionsContext);
  return (
    <div
      role="toolbar"
      aria-label="Globe settings"
      className="dropdown-glass absolute inset-x-2 bottom-3 mx-auto flex w-fit flex-wrap items-center justify-center gap-1 rounded-xl p-1 shadow-lg/10"
    >
      <FileSurfaceAction label={isPlaying ? "Pause" : "Play the days"} onPress={engine.play}>
        {isPlaying ? <PauseIcon className="size-3.5" /> : <PlayIcon className="size-3.5" />}
      </FileSurfaceAction>
      <Gap />
      <div className="flex items-center gap-2 ps-2 text-xs">
        <div className="flex w-24">
          <Slider
            label="Detail"
            value={detail}
            min={0}
            max={DETAILS - 1}
            step={1}
            onChange={engine.setDetail}
          />
        </div>
        <output className="w-26 whitespace-nowrap tabular-nums">{detailName(detail)}</output>
        <SharedTooltipTrigger
          render={
            <Toggle size="compact" pressed={isAuto} onPressedChange={() => engine.toggleAuto()} />
          }
          label="The detail follows the zoom"
        >
          Auto
        </SharedTooltipTrigger>
      </div>
      <Gap />
      {shops.map(({ id, label }) => (
        <SharedTooltipTrigger
          key={id}
          render={
            <Toggle
              size="compact"
              pressed={!hiddenShops.includes(id)}
              onPressedChange={(_, { event }) => {
                const isAlone = event instanceof MouseEvent && (event.ctrlKey || event.metaKey);
                const all = shops.map((shop) => shop.id);
                useGlobeOptions.setState({
                  hiddenShops: toggleShop(all, hiddenShops, id, isAlone),
                });
              }}
            />
          }
          label="Ctrl+click to show only this one"
        >
          <span className="px-1">{label}</span>
        </SharedTooltipTrigger>
      ))}
      <Gap />
      <BarsPopover />
      <FileSurfaceAction
        label="Rotate slowly"
        pressed={isSpinning}
        onPress={() => useGlobeOptions.setState({ isSpinning: !isSpinning })}
      >
        <Rotate3dIcon className="size-3.5" />
      </FileSurfaceAction>
      <FileSurfaceAction
        label="Sound for new orders"
        pressed={isSoundOn}
        onPress={() => useGlobeOptions.setState({ isSoundOn: !isSoundOn })}
      >
        {isSoundOn ? <Volume2Icon className="size-3.5" /> : <VolumeXIcon className="size-3.5" />}
      </FileSurfaceAction>
      <CheckButton />
      <FileSurfaceAction label="Show the whole globe" onPress={engine.home}>
        <MaximizeIcon className="size-3.5" />
      </FileSurfaceAction>
      {panes ? (
        <FileSurfaceAction label="Move the globe to the sidebar" onPress={panes.shrinkGlobe}>
          <PanelLeftIcon className="size-3.5" />
        </FileSurfaceAction>
      ) : null}
    </div>
  );
}

function BarsPopover() {
  const { isFading, fadeDays, barHeight } = useGlobeOptions();
  return (
    <Popover>
      <SharedTooltipTrigger
        render={
          <PopoverTrigger
            render={<Button variant="ghost-muted" size="icon-sm" aria-label="Bars" />}
          />
        }
        label="Bars"
      >
        <SlidersHorizontalIcon className="size-3.5" />
      </SharedTooltipTrigger>
      <PopoverPopup side="top" sideOffset={8} width="md" padding="compact" aria-label="Bars">
        <div className={cn(SETTING, "grid-cols-[1fr_auto]")}>
          Bars go down over time
          <Switch
            size="sm"
            aria-label="Bars go down over time"
            checked={isFading}
            onCheckedChange={(on) => useGlobeOptions.setState({ isFading: on })}
          />
        </div>
        <div className={cn(SETTING, "grid-cols-[6rem_1fr_3.5rem]")}>
          {isFading ? "Gone after" : "Height per order"}
          {isFading ? (
            <Slider
              label="Gone after"
              value={FADES.findLastIndex((days) => days <= fadeDays)}
              min={0}
              max={FADES.length - 1}
              step={1}
              onChange={(index) => useGlobeOptions.setState({ fadeDays: FADES[index]! })}
            />
          ) : (
            <Slider
              label="Height per order"
              value={barHeight}
              min={1}
              max={HIGHEST_BAR}
              step={1}
              onChange={(value) => useGlobeOptions.setState({ barHeight: value })}
            />
          )}
          <SettingValue>
            {isFading ? `${fadeDays} ${fadeDays === 1 ? "day" : "days"}` : barHeight}
          </SettingValue>
        </div>
      </PopoverPopup>
    </Popover>
  );
}

function Checked({ at, problem }: { readonly at: number | null; readonly problem: boolean }) {
  const m = useMessages();
  return (
    <>
      {problem ? "Could not check for new orders. " : ""}
      {at === null
        ? "Not updated yet"
        : `Updated ${formatRelativeTimeLabel(new Date(at).toISOString(), m)}`}
      . Click to check now.
    </>
  );
}
function CheckButton() {
  const { data, isLost } = useGlobeData();
  const hasProblem = isLost || data?.problem === "failed";
  const isChecking = data?.isChecking === true;
  return (
    <SharedTooltipTrigger
      render={
        <Button
          variant={hasProblem ? "ghost-warning" : "ghost"}
          size="icon-sm"
          aria-label={
            hasProblem ? "Could not check for new orders. Try again" : "Check for new orders"
          }
          onClick={() => void checkGlobe()}
        />
      }
      label={<Checked at={data?.checkedAt ?? null} problem={hasProblem} />}
    >
      {isChecking ? (
        <Spinner size="sm" />
      ) : hasProblem ? (
        <TriangleAlertIcon className="size-3.5" />
      ) : (
        <RefreshCwIcon className="size-3.5" />
      )}
    </SharedTooltipTrigger>
  );
}
