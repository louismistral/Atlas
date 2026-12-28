// [Atlas] A38 : barres d'intelligence et de prix d'un modèle, dans le sélecteur du chat et Réglages › Providers.
import { SharedTooltipTrigger } from "../../components/ui/shared-tooltip";
import { cn } from "../../lib/utils";
import { useKnownModelScores } from "./modelScores";

const NO_SCORE = { intelligence: null, costPerTask: null, inputPrice: null, outputPrice: null };
const dollars = (value: number) =>
  `$${value.toLocaleString("en-US", { minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2 })}`;

function Bar(props: { share: number | null; value: string; fill: string; valueWidth: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className="h-1 w-10 overflow-hidden rounded-full bg-muted-foreground/20">
        {props.share === null ? null : (
          <span
            className={cn("block h-full rounded-full", props.fill)}
            style={{ width: `max(${props.share * 100}%, 2px)` }}
          />
        )}
      </span>
      <span className={cn("text-right", props.valueWidth)}>{props.value}</span>
    </span>
  );
}

export function AtlasModelBars({ slug }: { readonly slug: string }) {
  const scores = useKnownModelScores();
  const highestPrice = Math.max(0, ...Object.values(scores).map((score) => score.outputPrice ?? 0));
  // Rien à comparer tant que le premier relevé n'est pas arrivé.
  if (highestPrice === 0) return null;
  const { intelligence, costPerTask, inputPrice, outputPrice } = scores[slug] ?? NO_SCORE;
  const lines = [
    intelligence === null
      ? "Intelligence: no score on the current test"
      : `Intelligence: ${Math.round(intelligence)} out of 100, at its best effort`,
    inputPrice === null || outputPrice === null
      ? "Price: unknown"
      : `Price: ${dollars(inputPrice)} in, ${dollars(outputPrice)} out per million tokens`,
    ...(costPerTask === null ? [] : [`Average cost of a test task: ${dollars(costPerTask)}`]),
  ];
  return (
    <SharedTooltipTrigger
      render={
        <span
          data-atlas="A38"
          role="img"
          aria-label={lines.join(". ")}
          className="me-1.5 flex shrink-0 items-center gap-3 text-2xs text-muted-foreground tabular-nums"
        />
      }
      label={
        <span className="flex flex-col gap-0.5">
          {lines.map((line) => (
            <span key={line}>{line}</span>
          ))}
          <span className="text-muted-foreground">Source: Artificial Analysis</span>
        </span>
      }
    >
      <Bar
        share={intelligence === null ? null : intelligence / 100}
        value={intelligence === null ? "–" : String(Math.round(intelligence))}
        fill="bg-primary"
        valueWidth="w-4"
      />
      <Bar
        share={outputPrice === null ? null : outputPrice / highestPrice}
        value={outputPrice === null ? "–" : dollars(outputPrice)}
        fill="bg-muted-foreground/70"
        valueWidth="w-7"
      />
    </SharedTooltipTrigger>
  );
}
