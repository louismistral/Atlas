// [Atlas] A35 : la roue de By thread, en bas au centre. À droite ce qui est dans le contexte, à gauche ce qui en est
// sorti ; une part par famille. Survolée, une part sort un peu de la roue et dit ce qu'elle pèse.
import { type PointerEvent, useEffect, useRef, useState } from "react";

import { cn } from "../../lib/utils";
import { FAMILY_COLORS, GRAPH_FAMILIES } from "./families";
import { type ContextSlice, type PlacedSlice, placeSlices } from "./thread";
import { formatTokens } from "./tokens";

const RADIUS = 96;
const THICK = { in: 12, out: 6 };
/** Autour de l'anneau, de quoi viser une part fine. */
const REACH = 40;
/** En degrés, entre deux parts. */
const GAP = 1.6;
/** Entre les deux moitiés, puis hors de la roue pour la part survolée. */
const SPLIT = 4;
const PULL = 7;

const NAMES = new Map<ContextSlice["id"], string>([
  ...GRAPH_FAMILIES.map(({ id, label }) => [id, label] as const),
  ["rest", "Everything else"],
]);
const colorOf = (id: ContextSlice["id"], isMono: boolean) =>
  id === "rest" ? "text-foreground/18" : isMono ? "text-foreground/70" : FAMILY_COLORS[id];

const GLIDE_MS = 450;
/** Un nombre qui va de l'ancien au nouveau. */
function useGlide(goal: number) {
  const [value, setValue] = useState(goal);
  const last = useRef(goal);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- suit l'horloge de l'écran, le temps du mouvement
  useEffect(() => {
    const from = last.current;
    const start = performance.now();
    const isStill = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let frame = 0;
    const step = (now: number) => {
      const part = isStill ? 1 : Math.min(1, Math.max(0, now - start) / GLIDE_MS);
      last.current = goal + (from - goal) * (1 - part) ** 3;
      setValue(last.current);
      if (part < 1) frame = requestAnimationFrame(step);
    };
    if (from !== goal) frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [goal]);
  return value;
}

function Total({ tokens, label }: { readonly tokens: number; readonly label: string }) {
  const value = useGlide(tokens);
  return (
    <>
      <text
        textAnchor="middle"
        y="7"
        fontSize={40}
        className="fill-foreground font-light tracking-tight"
      >
        {formatTokens(Math.round(value))}
      </text>
      <text textAnchor="middle" y="29" fontSize={12} className="fill-muted-foreground">
        {label}
      </text>
    </>
  );
}

function Slice(props: {
  readonly slice: PlacedSlice;
  readonly isSplit: boolean;
  readonly isMono: boolean;
  readonly hovered: string | null;
}) {
  const { slice, isSplit, isMono, hovered } = props;
  const { id, key, isOut, start, length } = slice;
  const thick = isOut ? THICK.out : THICK.in;
  const middle = ((start + length / 2 - 90) * Math.PI) / 180;
  const pull = hovered === key ? PULL : 0;
  const split = isSplit ? (isOut ? -SPLIT : SPLIT) : 0;
  const strength = (isOut ? 0.5 : 1) * (hovered === null || hovered === key ? 1 : 0.35);
  return (
    <circle
      r={RADIUS - thick / 2}
      pathLength={360}
      fill="none"
      stroke="currentColor"
      strokeWidth={thick}
      strokeDasharray={`${Math.max(0.5, length - GAP)} 360`}
      strokeDashoffset={-(start + GAP / 2)}
      transform="rotate(-90)"
      className={cn(
        "transition-[stroke-dasharray,stroke-dashoffset,translate,opacity] duration-300 ease-out motion-reduce:transition-none",
        colorOf(id, isMono),
      )}
      style={{
        opacity: strength,
        translate: `${split + Math.cos(middle) * pull}px ${Math.sin(middle) * pull}px`,
      }}
    />
  );
}

/** À côté de sa moitié : son total, ou ses familles quand on la survole. */
function Side(props: {
  readonly isOut?: boolean;
  readonly slices: ReadonlyArray<PlacedSlice>;
  readonly value: string | null;
  readonly isMono: boolean;
  readonly hovered: PlacedSlice | null;
}) {
  const { isOut = false, slices, value, isMono, hovered } = props;
  return (
    <div
      className={cn(
        "flex min-w-0 flex-col gap-1.5 text-2xs text-muted-foreground tabular-nums",
        isOut && "items-end text-end",
      )}
    >
      {hovered?.isOut === isOut ? (
        slices.map(({ id, key }) => (
          <span
            key={key}
            className={cn(
              "flex max-w-full items-center gap-1.5",
              isOut && "flex-row-reverse",
              hovered.key === key && "text-foreground",
            )}
          >
            <span className={cn("size-1.5 rounded-full bg-current", colorOf(id, isMono))} />
            <span className="truncate">{NAMES.get(id)}</span>
          </span>
        ))
      ) : slices.length === 0 ? null : (
        <>
          <span>{isOut ? "Out of context" : "In context"}</span>
          {value === null ? null : (
            <span className={cn("text-xs font-medium", !isOut && "text-foreground")}>{value}</span>
          )}
        </>
      )}
    </div>
  );
}

export function ContextWheel(props: {
  readonly inside: ReadonlyArray<ContextSlice>;
  readonly outside: ReadonlyArray<ContextSlice>;
  readonly used: number;
  readonly dropped: number;
  /** Ce que le modèle peut garder ; null : pas dit. */
  readonly max: number | null;
  readonly isMono: boolean;
  /** La roue est devant la liste : elle lui passe la molette. */
  readonly onScroll: (deltaY: number) => void;
}) {
  const { inside, outside, used, dropped, max, isMono, onScroll } = props;
  const [key, setKey] = useState<string | null>(null);
  const slices = placeSlices(inside, outside);
  const hovered = slices.find((slice) => slice.key === key) ?? null;
  const isSplit = inside.length > 0 && outside.length > 0;
  const files = hovered?.files ?? 0;
  const label =
    hovered === null
      ? "tokens"
      : `${NAMES.get(hovered.id)}${files === 0 ? "" : ` · ${files} ${files === 1 ? "file" : "files"}`}`;
  const aim = (event: PointerEvent<SVGCircleElement>) => {
    const box = event.currentTarget.ownerSVGElement!.getBoundingClientRect();
    const x = event.clientX - box.x - box.width / 2;
    const y = event.clientY - box.y - box.height / 2;
    const angle = ((Math.atan2(y, x) * 180) / Math.PI + 450) % 360;
    setKey(
      slices.find(({ start, length }) => angle < start + length && angle >= start)?.key ?? null,
    );
  };
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-16 grid h-(--wheel) grid-cols-[minmax(0,1fr)_var(--wheel)_minmax(0,1fr)] items-center gap-6 px-2">
      <Side
        isOut
        slices={slices.filter(({ isOut }) => isOut)}
        value={formatTokens(dropped)}
        isMono={isMono}
        hovered={hovered}
      />
      <svg
        viewBox="-104 -104 208 208"
        role="img"
        aria-label={`${formatTokens(used)} tokens in context, ${formatTokens(dropped)} out. ${slices
          .map(
            ({ id, isOut, tokens }) =>
              `${isOut ? "Out" : "In"}, ${NAMES.get(id)}: ${formatTokens(tokens)}`,
          )
          .join(". ")}`}
        className="size-(--wheel) overflow-visible tabular-nums"
      >
        {slices.map((slice) => (
          <Slice
            key={slice.key}
            slice={slice}
            isSplit={isSplit}
            isMono={isMono}
            hovered={hovered?.key ?? null}
          />
        ))}
        <Total tokens={hovered?.tokens ?? used} label={label} />
        <circle
          r={RADIUS - THICK.in / 2}
          fill="none"
          stroke="transparent"
          strokeWidth={REACH}
          className="[pointer-events:stroke]"
          onPointerMove={aim}
          onPointerLeave={() => setKey(null)}
          onWheel={({ deltaY }) => onScroll(deltaY)}
        />
      </svg>
      <Side
        slices={slices.filter(({ isOut }) => !isOut)}
        value={max === null ? null : `${Math.round((used / max) * 100)}% of ${formatTokens(max)}`}
        isMono={isMono}
        hovered={hovered}
      />
    </div>
  );
}
