// [Atlas] A36 : la barre flottante du globe, comme celle du graphe : lecture, détail, boutiques, rotation, relecture,
// cadrage.
import type { GlobeShop } from "@t3tools/contracts";
import {
  MaximizeIcon,
  PauseIcon,
  PlayIcon,
  RefreshCwIcon,
  Rotate3dIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useStore } from "zustand";

import { FileSurfaceAction } from "../../components/files/fileSurfaceChrome";
import { Button } from "../../components/ui/button";
import { SharedTooltipTrigger } from "../../components/ui/shared-tooltip";
import { Spinner } from "../../components/ui/spinner";
import { Toggle } from "../../components/ui/toggle";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { Slider } from "../Slider";
import { detailName, DETAILS, type GlobeEngine } from "./engine";
import { checkGlobe, useGlobeData, useGlobeOptions } from "./globeStore";
import { toggleShop } from "./orders";

const Gap = () => <span className="mx-0.5 h-4 w-px bg-border" />;

export function GlobeIsland({
  engine,
  shops,
}: {
  readonly engine: GlobeEngine;
  readonly shops: ReadonlyArray<GlobeShop>;
}) {
  const { isPlaying, detail, isAuto } = useStore(engine.view);
  const { hiddenShops, isSpinning } = useGlobeOptions();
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
      <FileSurfaceAction
        label="Rotate slowly"
        pressed={isSpinning}
        onPress={() => useGlobeOptions.setState({ isSpinning: !isSpinning })}
      >
        <Rotate3dIcon className="size-3.5" />
      </FileSurfaceAction>
      <CheckButton />
      <FileSurfaceAction label="Show the whole globe" onPress={engine.home}>
        <MaximizeIcon className="size-3.5" />
      </FileSurfaceAction>
    </div>
  );
}

const Checked = ({ at, problem }: { readonly at: number | null; readonly problem: boolean }) => (
  <>
    {problem ? "Could not check for new orders. " : ""}
    {at === null
      ? "Not updated yet"
      : `Updated ${formatRelativeTimeLabel(new Date(at).toISOString())}`}
    . Click to check now.
  </>
);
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
