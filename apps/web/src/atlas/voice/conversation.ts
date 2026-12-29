// [Atlas] A39 : la conversation à voix haute. Une seule à la fois : il n'y a qu'un micro et qu'une voix.
import type { VoiceInputErrorCode, VoiceInputPhase } from "@t3tools/client-runtime/voice-input";
import { useSyncExternalStore } from "react";

import type { useQuietThreadVisibleTurnItems } from "../../state/entities";
import { createEar } from "./ear";

type Stage = "idle" | "opening" | "listening" | "sent" | "reading";
export interface Conversation {
  readonly threadKey: string;
  readonly ear: ReturnType<typeof createEar>;
  /** Les réponses déjà lues, ou coupées. */
  readonly read: Set<string>;
  /** Le dernier message fini au départ : seuls les suivants sont lus. `undefined` tant qu'il n'est pas cherché. */
  after?: string | null;
  /** La saisie où s'écrit ce que dit Louis. */
  owner: string | null;
  stage: Stage;
  isBriefed: boolean;
  /** Prises d'affilée où rien n'a été entendu. */
  unheard: number;
}

let current: Conversation | null = null;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const publish = () => {
  for (const listener of listeners) listener();
};

export const useConversation = () => useSyncExternalStore(subscribe, () => current);
export const useStage = () => useSyncExternalStore(subscribe, () => current?.stage ?? "idle");

export const createConversation = (threadKey: string): Conversation => ({
  threadKey,
  ear: createEar(),
  read: new Set(),
  owner: null,
  stage: "idle",
  isBriefed: false,
  unheard: 0,
});
export function startConversation(threadKey: string) {
  current = createConversation(threadKey);
  publish();
}
/** Arrête `conversation`, ou celle en cours ; sa vue coupe alors le micro et la voix. */
export function endConversation(conversation = current) {
  if (current === null || conversation !== current) return;
  current = null;
  publish();
}
/** Arrête en laissant la dictée à T3, avec son texte ou son erreur. */
export function handOver(conversation: Conversation) {
  conversation.owner = null;
  endConversation(conversation);
}
export function setStage(conversation: Conversation, stage: Stage) {
  if (conversation.stage === stage) return;
  conversation.stage = stage;
  publish();
}

/** Un message, sans son texte : T3 le tient à part, pour ne pas redessiner la session à chaque mot reçu. */
export interface Line {
  readonly id: string;
  readonly itemId: string;
  readonly role: "user" | "assistant";
  readonly isStreaming: boolean;
}
export const selectLines = (
  rows: ReturnType<typeof useQuietThreadVisibleTurnItems>,
): ReadonlyArray<Line> =>
  rows.flatMap(({ item }): Line[] =>
    item.type === "user_message"
      ? [{ id: item.messageId, itemId: item.id, role: "user", isStreaming: false }]
      : item.type === "assistant_message"
        ? [{ id: item.messageId, itemId: item.id, role: "assistant", isStreaming: item.streaming }]
        : [],
  );
export const isFinishedReply = (line: Line) => line.role === "assistant" && !line.isStreaming;

/** Ce que la conversation doit faire maintenant ; `null` : attendre. */
export function nextStep(
  conversation: Conversation,
  now: {
    readonly stage: Stage;
    readonly lines: ReadonlyArray<Line>;
    /** La dictée de cette saisie ; `idle` quand elle est ailleurs. */
    readonly phase: VoiceInputPhase;
    readonly errorCode: VoiceInputErrorCode | undefined;
    /** La dictée part dès qu'elle est écrite. */
    readonly sendPending: boolean;
    readonly isReading: boolean;
    readonly isWorking: boolean;
    readonly isAsking: boolean;
  },
):
  | { readonly do: "sent" | "end" | "handOver" }
  | { readonly do: "read"; readonly reply: Line }
  | { readonly do: "listen"; readonly inMs: number }
  | null {
  const { stage, lines, phase } = now;
  if (conversation.after === undefined)
    conversation.after = lines.findLast((line) => !line.isStreaming)?.id ?? null;
  if (phase === "preparing" || phase === "recording")
    return now.sendPending && stage !== "sent" ? { do: "sent" } : null;
  if (phase === "transcribing" || phase === "post-processing") {
    // Arrêtée à la main, la dictée reste dans la saisie : Louis reprend au clavier.
    if (!now.sendPending) return { do: "handOver" };
    return stage === "sent" ? null : { do: "sent" };
  }
  if (stage === "opening" || stage === "reading") return null;
  if (stage !== "idle" && phase === "error")
    return now.errorCode === "no-speech" && ++conversation.unheard < 3
      ? { do: "listen", inMs: 0 }
      : { do: "handOver" };
  // La prise s'est arrêtée sans envoi : Louis l'a jetée avec Échap.
  if (stage === "listening") return { do: "end" };
  if (now.isReading) return null;
  const start = lines.findIndex(({ id }) => id === conversation.after);
  if (start !== -1 || conversation.after === null) {
    const reply = lines
      .slice(start + 1)
      .find((line) => isFinishedReply(line) && !conversation.read.has(line.id));
    if (reply) return { do: "read", reply };
  }
  const last = lines.at(-1);
  if (now.isWorking || now.isAsking || last?.isStreaming) return null;
  // Un message encore sans réponse : on laisse à l'agent le temps de commencer.
  return { do: "listen", inMs: stage === "sent" && last?.role === "user" ? 8000 : 500 };
}

let views = 0;
/** Une vue montre `conversation`. Une seconde sans vue l'arrête : Louis est parti, le micro ne reste pas ouvert. */
export function showConversation(conversation: Conversation) {
  views++;
  return () => {
    views--;
    // Un brouillon envoyé change de vue en devenant une session.
    window.setTimeout(() => {
      if (views === 0) endConversation(conversation);
    }, 1000);
  };
}

const MARK = "🎙️";
const BRIEF = `\n\n(Conversation à voix haute : ta réponse m'est lue. Tant que mes messages commencent par ${MARK}, réponds en quelques phrases courtes, faciles à écouter, sans liste, tableau ni code.)`;

/** Ce que Louis vient de dicter dans la saisie `owner`, marqué comme dit à voix haute pendant une conversation. */
export function spokenPrompt(owner: string, text: string) {
  if (current === null || current.owner !== owner) return text;
  const brief = current.isBriefed ? "" : BRIEF;
  current.isBriefed = true;
  current.unheard = 0;
  return `${MARK} ${text}${brief}`;
}
