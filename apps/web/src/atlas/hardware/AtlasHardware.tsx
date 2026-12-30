// [Atlas] A40 : dans le détail de session, la température du processeur, puis la carte graphique et sa mémoire.
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useEffect, useState } from "react";

import { UsageRow, type UsageTone } from "../../components/chat/ThreadDetailsUsage";
import { formatBytes } from "../../lib/formatBytes";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { atlasRequest } from "../request";

interface Hardware {
  readonly cpuTemperature: number | null;
  readonly gpu: {
    readonly name: string;
    readonly usage: number | null;
    readonly temperature: number | null;
    readonly usedMemory: number | null;
    readonly totalMemory: number | null;
    readonly power: number | null;
  } | null;
}

const READ_EVERY_MS = 5000;
/** Où l'orange puis le rouge commencent : le processeur ralentit à 100 °C, la carte vise 87 °C au plus. */
const LIMITS = { cpu: [90, 100], gpu: [80, 87], memory: [90, 97] } as const;
const toneOf = (value: number, [warm, hot]: readonly [number, number]): UsageTone =>
  value >= hot ? "error" : value >= warm ? "warning" : null;

/** Le matériel de ce PC, relu tant que `isShown` : le panneau est à l'écran. */
export function useHardware(environmentId: EnvironmentId, isShown: boolean) {
  const [hardware, setHardware] = useState<Hardware | null>(null);
  // La route lit ce PC, pas une autre machine.
  const isWatching = usePrimaryEnvironmentId() === environmentId && isShown;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- relit le matériel tant que le panneau est à l'écran
  useEffect(() => {
    if (!isWatching) return;
    let alive = true;
    const load = () =>
      void atlasRequest("/api/atlas/hardware")
        .then((response) => (response.ok ? (response.json() as Promise<Hardware>) : null))
        .catch(() => null)
        .then((next) => alive && setHardware(next));
    load();
    const timer = window.setInterval(load, READ_EVERY_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [isWatching]);
  return hardware;
}

const joined = (...parts: ReadonlyArray<string | null>) =>
  parts.filter((part) => part !== null).join(" · ");
const degrees = (value: number | null) => (value === null ? null : `${Math.round(value)} °C`);

/** La ligne du processeur de T3, avec sa température. */
export function cpuTemperature(
  hardware: Hardware | null,
  row: { readonly value: string; readonly tone: UsageTone },
) {
  const temperature = hardware?.cpuTemperature ?? null;
  if (temperature === null) return row;
  return {
    value: joined(row.value, degrees(temperature)),
    tone: row.tone ?? toneOf(temperature, LIMITS.cpu),
  };
}

export function AtlasGpuRows({ hardware }: { readonly hardware: Hardware | null }) {
  if (!hardware?.gpu) return null;
  const { name, usage, temperature, usedMemory, totalMemory, power } = hardware.gpu;
  const value = joined(usage === null ? null : `${Math.round(usage)}%`, degrees(temperature));
  const watts = power === null ? [] : [`Power: ${Math.round(power)} W`];
  const share = usedMemory === null || !totalMemory ? null : (usedMemory / totalMemory) * 100;
  return (
    <>
      {value === "" ? null : (
        <UsageRow
          label="GPU"
          fill={usage}
          tone={temperature === null ? null : toneOf(temperature, LIMITS.gpu)}
          muted
          value={value}
          description={watts}
          tooltip={
            <>
              <span className="text-foreground">{name}</span>
              {watts.map((line) => (
                <span key={line} className="text-muted-foreground">
                  {line}
                </span>
              ))}
            </>
          }
        />
      )}
      {share === null ? null : (
        <UsageRow
          label="VRAM"
          fill={share}
          tone={toneOf(share, LIMITS.memory)}
          muted
          value={`${formatBytes(usedMemory!)} / ${formatBytes(totalMemory!)}`}
          tooltip={
            <span className="text-foreground">
              Video memory: {formatBytes(totalMemory! - usedMemory!)} available
            </span>
          }
        />
      )}
    </>
  );
}
