// [Atlas] A39 : le bouton de la conversation à voix haute, à côté du micro.
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { AudioLinesIcon } from "lucide-react";

import { Button } from "../../components/ui/button";
import { SharedTooltipTrigger } from "../../components/ui/shared-tooltip";
import { toastManager } from "../../components/ui/toast";
import { getClientSettings } from "../../hooks/useSettings";
import { warmReadAloud } from "../../speech/readAloud";
import { endConversation, startConversation, useConversation } from "./conversation";

/** Dit pourquoi rien ne peut être lu, si aucune voix n'est encore choisie. */
export function hasVoice() {
  if (getClientSettings().readAloud.provider !== "off") return true;
  toastManager.add({
    type: "info",
    title: "No voice to read with yet",
    description: "Estelle installs on her own at startup. Settings › Voice shows the voices.",
  });
  return false;
}

export function AtlasConversationButton({
  thread,
  isDisabled,
}: {
  readonly thread: { readonly environmentId: EnvironmentId; readonly id: ThreadId } | undefined;
  readonly isDisabled: boolean;
}) {
  const conversation = useConversation();
  if (!thread) return null;
  const threadKey = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
  const isOn = conversation?.threadKey === threadKey;
  const label = isOn ? "End the conversation" : "Talk with the agent";
  return (
    <SharedTooltipTrigger
      render={
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label={label}
          aria-pressed={isOn}
          disabled={isDisabled && !isOn}
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => {
            if (isOn) endConversation();
            else if (hasVoice()) {
              warmReadAloud(getClientSettings().readAloud);
              startConversation(threadKey);
            }
          }}
          className="shrink-0"
        />
      }
      label={label}
    >
      <AudioLinesIcon />
    </SharedTooltipTrigger>
  );
}
