// [Atlas] A39 : les boutons d'une réponse en cours de lecture, à sa fin et dans la barre de T3 au-dessus de la saisie.
import { PauseIcon, PlayIcon, RotateCcwIcon } from "lucide-react";
import { useSyncExternalStore, type ComponentProps, type ReactNode } from "react";

import { ReadAloudButton } from "../../components/chat/ReadAloudButton";
import { Button } from "../../components/ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../components/ui/tooltip";
import { readAloudController } from "../../speech/readAloud";
import { useConversation } from "./conversation";
import { HAS_ORB, VoiceOrb } from "./orb/VoiceOrb";
import { pauseOrResumeReading, restartReading, skipReading } from "./reading";

function ReadingButton(props: {
  readonly label: string;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            size="xs"
            variant="ghost"
            aria-label={props.label}
            onClick={props.onClick}
          />
        }
      >
        {props.children}
      </TooltipTrigger>
      <TooltipPopup>{props.label}</TooltipPopup>
    </Tooltip>
  );
}

/** Recommencer, reculer et avancer de dix secondes dans la réponse `id`, en cours de lecture. */
export function AtlasReadingSkips({ id }: { readonly id: string | null }) {
  if (id === null) return null;
  return (
    <span data-atlas="A39" className="flex shrink-0 items-center tabular-nums">
      <ReadingButton label="Restart" onClick={() => restartReading(id)}>
        <RotateCcwIcon className="size-3" />
      </ReadingButton>
      <ReadingButton label="Back 10 seconds" onClick={() => skipReading(id, -10)}>
        −10 s
      </ReadingButton>
      <ReadingButton label="Forward 10 seconds" onClick={() => skipReading(id, 10)}>
        +10 s
      </ReadingButton>
    </span>
  );
}

/** Le haut-parleur de T3 sous une réponse ; pendant sa lecture, pause et les sauts à la place. */
export function AtlasReadAloudButton(props: ComponentProps<typeof ReadAloudButton>) {
  const status = useSyncExternalStore(readAloudController.subscribe, () => {
    const reading = readAloudController.getSnapshot();
    return reading.id === props.id && reading.status !== "error" ? reading.status : "idle";
  });
  if (status === "idle") return <ReadAloudButton {...props} />;
  const isPaused = status === "paused";
  return (
    <span data-atlas-reading className="flex items-center">
      <ReadingButton
        label={isPaused ? "Resume reading" : "Pause reading"}
        onClick={pauseOrResumeReading}
      >
        {isPaused ? (
          <PlayIcon className="size-3 fill-current" />
        ) : (
          <PauseIcon className="size-3 fill-current" />
        )}
      </ReadingButton>
      <AtlasReadingSkips id={props.id} />
    </span>
  );
}

/** L'orbe de la barre de lecture, plus haute que la barre ; sans carte graphique, `children` (l'onde de T3). */
export function AtlasReadingOrb({
  isPaused,
  children,
}: {
  readonly isPaused: boolean;
  readonly children: ReactNode;
}) {
  const isLoading = useSyncExternalStore(
    readAloudController.subscribe,
    () => readAloudController.getSnapshot().status === "loading",
  );
  // Pendant une conversation, la grande orbe est déjà là.
  const isTalking = useConversation() !== null;
  if (!HAS_ORB || isTalking) return children;
  return (
    <VoiceOrb
      state={isPaused ? "rest" : isLoading ? "think" : "speak"}
      className="absolute right-0 -bottom-1 size-16"
    />
  );
}
