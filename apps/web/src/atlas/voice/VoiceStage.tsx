// [Atlas] A39 : la grande orbe, au milieu de la session, au-dessus de la saisie.
import { XIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "../../components/ui/button";
import { cn } from "../../lib/utils";
import { HAS_ORB, VoiceOrb, type OrbState } from "./orb/VoiceOrb";

const FADE_MS = 300;

export function VoiceStage({
  state,
  bottom,
  conversation,
}: {
  /** `null` : l'orbe s'efface. */
  readonly state: OrbState | null;
  /** Où commence la saisie, depuis le bas de la session. */
  readonly bottom: number | string;
  /** Pendant une conversation, l'orbe se clique et dit où on en est. */
  readonly conversation?: {
    readonly status: string;
    /** Ce que fait un clic ; absent quand il n'y a rien à faire. */
    readonly action: string | null;
    readonly onAct: () => void;
    readonly onEnd: () => void;
  } | null;
}) {
  const [shown, setShown] = useState(state);
  if (state !== null && state !== shown) setShown(state);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- laisse à l'orbe le temps de s'effacer avant de l'enlever
  useEffect(() => {
    if (state !== null) return;
    const timer = window.setTimeout(() => setShown(null), FADE_MS);
    return () => window.clearTimeout(timer);
  }, [state]);
  if (shown === null) return null;
  const orb = HAS_ORB ? <VoiceOrb state={shown} className="size-full rounded-full" /> : null;
  return (
    <div
      data-atlas="A39"
      className={cn(
        "chat-composer-lane pointer-events-none absolute inset-x-0 top-0 z-10 flex flex-col items-center justify-center gap-3 transition-opacity duration-300 ease-out starting:opacity-0 motion-reduce:transition-none",
        state === null && "opacity-0",
      )}
      style={{ bottom, containerType: "size" }}
    >
      <div
        className="shrink-0 transition-[scale] duration-300 ease-out starting:scale-90 motion-reduce:transition-none"
        style={{
          // Au plus 26 rem, et toujours en entier dans une petite zone.
          width: "min(26rem, 78cqmin)",
          height: "min(26rem, 78cqmin)",
          // Le texte s'efface derrière elle, dans la couleur du fond.
          background:
            "radial-gradient(closest-side, var(--background) 76%, color-mix(in srgb, var(--background) 60%, transparent) 88%, transparent)",
        }}
      >
        {conversation?.action ? (
          <button
            type="button"
            aria-label={conversation.action}
            onClick={conversation.onAct}
            className="pointer-events-auto size-full cursor-pointer rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          >
            {orb}
          </button>
        ) : (
          orb
        )}
      </div>
      {conversation ? (
        <div className="pointer-events-auto flex shrink-0 items-center gap-1 rounded-full border bg-popover py-0.5 pr-0.5 pl-3 text-popover-foreground text-sm shadow-lg">
          <span role="status">{conversation.status}</span>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label="End the conversation"
            onClick={conversation.onEnd}
          >
            <XIcon />
          </Button>
        </div>
      ) : null}
    </div>
  );
}
