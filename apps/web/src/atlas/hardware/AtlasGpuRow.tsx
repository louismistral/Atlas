// [Atlas] A40 : la carte graphique (usage et température) sous le CPU, dans le détail de session.
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useEffect, useState } from "react";

import { UsageRow } from "../../components/chat/ThreadDetailsUsage";
import { formatBytes } from "../../lib/formatBytes";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { atlasRequest } from "../request";

interface Gpu {
  readonly name: string;
  readonly usage: number | null;
  readonly temperature: number | null;
  readonly usedMemory: number | null;
  readonly totalMemory: number | null;
  readonly power: number | null;
}

const READ_EVERY_MS = 5000;
/** La carte vise 87 °C au plus, et ralentit juste après. */
const [WARM, HOT] = [80, 87];

export function AtlasGpuRow({
  environmentId,
  active,
}: {
  readonly environmentId: EnvironmentId;
  /** Le panneau est à l'écran : sinon, rien n'est lu. */
  readonly active: boolean;
}) {
  const [gpu, setGpu] = useState<Gpu | null>(null);
  // La route lit la carte de ce PC, pas celle d'une autre machine.
  const isWatching = usePrimaryEnvironmentId() === environmentId && active;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- relit la carte graphique tant que le panneau est à l'écran
  useEffect(() => {
    if (!isWatching) return;
    let alive = true;
    const load = () =>
      void atlasRequest("/api/atlas/gpu")
        .then((response) => (response.ok ? (response.json() as Promise<Gpu | null>) : null))
        .catch(() => null)
        .then((next) => alive && setGpu(next));
    load();
    const timer = window.setInterval(load, READ_EVERY_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [isWatching]);
  if (gpu === null) return null;
  const { name, usage, temperature, usedMemory, totalMemory, power } = gpu;
  const value = [
    usage === null ? null : `${Math.round(usage)}%`,
    temperature === null ? null : `${Math.round(temperature)} °C`,
  ]
    .filter((part) => part !== null)
    .join(" · ");
  if (value === "") return null;
  const details = [
    usedMemory === null || totalMemory === null
      ? null
      : `Video memory: ${formatBytes(usedMemory)} / ${formatBytes(totalMemory)}`,
    power === null ? null : `Power: ${Math.round(power)} W`,
  ].filter((detail) => detail !== null);
  return (
    <UsageRow
      label="GPU"
      fill={usage}
      tone={
        temperature === null || temperature < WARM ? null : temperature < HOT ? "warning" : "error"
      }
      muted
      value={value}
      description={details}
      tooltip={
        <>
          <span className="text-foreground">{name}</span>
          {details.map((detail) => (
            <span key={detail} className="text-muted-foreground">
              {detail}
            </span>
          ))}
        </>
      }
    />
  );
}
