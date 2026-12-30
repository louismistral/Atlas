// [Atlas] A39 : la voix dans une session : double Alt gauche, l'orbe de la dictée, et la conversation à voix haute.
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { voiceInputBlocksSubmission } from "@t3tools/client-runtime/voice-input";
import * as Option from "effect/Option";
import { use, useEffect, useSyncExternalStore, type RefObject } from "react";

import {
  BackgroundThreadContext,
  HiddenThreadContext,
} from "../../components/chat/backgroundThread";
import type { ChatComposerHandle } from "../../components/chat/ChatComposer";
import { ESCAPE_LAYER_SELECTOR } from "../../components/chat/composerFocusRedirect";
import { threadLinkOrigins } from "../../components/chat/MarkdownThreadLink";
import { toastReadAloudError } from "../../components/chat/ReadAloudButton";
import { toastManager } from "../../components/ui/toast";
import { getClientSettings } from "../../hooks/useSettings";
import { useStableCallback } from "../../hooks/useStableCallback";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { readAloudController } from "../../speech/readAloud";
import { useVoiceTranscriptionDestination } from "../../speech/useEnvironmentSpeechInput";
import {
  useRetainedVoiceInputSession,
  useVoiceInputSessionSnapshot,
} from "../../speech/voiceInputSession";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { useQuietThreadVisibleTurnItemsValue } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { usePreparedConnection } from "../../state/session";
import { environmentThreadDetails } from "../../state/threads";
import { PaneActionsContext } from "../panes/paneActions";
import {
  endConversation,
  handOver,
  isFinishedReply,
  nextStep,
  selectLines,
  setStage,
  showConversation,
  useConversation,
  useStage,
  type Conversation,
  type Line,
} from "./conversation";
import { hasVoice } from "./ConversationButton";
import { answerDoubleAlt, leadDoubleAlt } from "./doubleAlt";
import { installEstelle } from "./installVoice";
import type { OrbState } from "./orb/VoiceOrb";
import { pauseOrResumeReading } from "./reading";
import { VoiceStage } from "./VoiceStage";

const STATUS: Record<OrbState, string> = {
  rest: "One moment",
  listen: "Listening",
  think: "Thinking",
  speak: "Speaking",
};

export function AtlasVoice({
  threadKey,
  environmentId,
  thread,
  composer,
  isWorking,
  isAsking,
  bottom,
}: {
  readonly threadKey: string;
  readonly environmentId: EnvironmentId;
  /** `null` tant que la session n'existe pas sur le serveur. */
  readonly thread: ScopedThreadRef | null;
  readonly composer: RefObject<ChatComposerHandle | null>;
  /** L'agent travaille, ou un message part. */
  readonly isWorking: boolean;
  /** L'agent attend une autorisation ou une réponse. */
  readonly isAsking: boolean;
  /** Où commence la saisie, depuis le bas de la session. */
  readonly bottom: number | string;
}) {
  const view = useOwnerWindow();
  const isInFront = use(PaneActionsContext)?.isActive !== false;
  const isBackground = use(BackgroundThreadContext);
  const isHidden = use(HiddenThreadContext);
  const primary = Option.getOrNull(usePreparedConnection(usePrimaryEnvironmentId()));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- installe la voix une fois le serveur de ce PC joint
  useEffect(() => {
    if (primary) void installEstelle(primary);
  }, [primary]);

  const running = useConversation();
  const conversation = running?.threadKey === threadKey ? running : null;
  const stage = useStage();
  const { session } = useRetainedVoiceInputSession(useVoiceTranscriptionDestination());
  const { state: dictation, sendPending } = useVoiceInputSessionSnapshot(session);
  // La dictée de cette saisie, pas celle d'une autre session.
  const isHere = useSyncExternalStore(
    session?.subscribe ?? noSubscription,
    () =>
      session !== null && session.ownerKey === (composer.current?.getAttachmentTargetKey() ?? ""),
  );
  const { phase, errorCode } = dictation;
  const isDictating = isHere && voiceInputBlocksSubmission(dictation);
  const { status: reading } = useSyncExternalStore(
    readAloudController.subscribe,
    readAloudController.getSnapshot,
  );
  const isReading = reading === "loading" || reading === "playing" || reading === "paused";

  const lines = useQuietThreadVisibleTurnItemsValue(thread, selectLines);
  const textOf = (reply: Line) =>
    (thread &&
      appAtomRegistry.get(
        environmentThreadDetails.assistantMessageTextAtom(thread, reply.itemId),
      )) ??
    "";
  const readReply = async (reply: Line) => {
    const id = `${threadKey}:${reply.id}`;
    await readAloudController.toggle(id, textOf(reply), getClientSettings().readAloud, {
      appOrigins: threadLinkOrigins(environmentId),
    });
    toastReadAloudError(id, "Could not read aloud");
  };

  const listen = useStableCallback(async (talk: Conversation) => {
    const input = composer.current;
    if (!input) return;
    // T3 a refusé l'envoi, et dit pourquoi : le texte est resté, Louis reprend au clavier.
    if (talk.stage === "sent" && input.readSnapshot().value.trim()) return handOver(talk);
    talk.owner = input.getAttachmentTargetKey();
    setStage(talk, "opening");
    await input.atlasSpeech.start();
    if (talk.stage === "opening") setStage(talk, "listening");
  });
  const speak = useStableCallback(async (talk: Conversation, reply: Line) => {
    talk.read.add(reply.id);
    setStage(talk, "reading");
    await readReply(reply);
    setStage(talk, "idle");
  });
  /** Coupe court : envoie ce qui est dit, ou fait taire l'agent. */
  const cutShort = useStableCallback(() => {
    if (isHere && phase === "recording") composer.current?.atlasSpeech.send();
    else if (conversation && isReading) {
      for (const line of lines) if (isFinishedReply(line)) conversation.read.add(line.id);
      readAloudController.stop();
    }
  });
  const release = useStableCallback((ended: Conversation) => {
    if (ended.owner !== null && session?.ownerKey === ended.owner) session.cancel();
    readAloudController.stop();
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fait avancer la conversation quand le micro, la voix ou l'agent changent
  useEffect(() => {
    if (!conversation) return;
    if (isHidden) return endConversation(conversation);
    const step = nextStep(conversation, {
      stage,
      lines,
      phase: isHere ? phase : "idle",
      errorCode,
      sendPending,
      isReading,
      isWorking,
      isAsking,
    });
    switch (step?.do) {
      case "sent":
        return setStage(conversation, "sent");
      case "end":
        return endConversation(conversation);
      case "handOver":
        return handOver(conversation);
      case "read":
        return void speak(conversation, step.reply);
      case "listen": {
        const timer = window.setTimeout(() => void listen(conversation), step.inMs);
        return () => window.clearTimeout(timer);
      }
    }
  }, [
    conversation,
    stage,
    isHidden,
    lines,
    isHere,
    phase,
    errorCode,
    sendPending,
    isReading,
    isWorking,
    isAsking,
    listen,
    speak,
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- suit le niveau du micro pour envoyer quand la phrase est finie
  useEffect(() => {
    if (!conversation || !session || !isHere || phase !== "recording") return;
    const hear = conversation.ear();
    return session.subscribeLevel(() => {
      if (session.state.phase !== "recording") return;
      const heard = hear(session.getLevelHistory().at(-1) ?? 0);
      if (heard === "end") composer.current?.atlasSpeech.send();
      else if (heard === "nobody") endConversation(conversation);
    });
  }, [conversation, session, isHere, phase, composer]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- coupe le micro et la voix quand la conversation finit ou que la session quitte l'écran
  useEffect(() => {
    if (!conversation) return;
    const hide = showConversation(conversation);
    return () => {
      release(conversation);
      hide();
    };
  }, [conversation, release]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Échap quitte la conversation, où que soit le curseur
  useEffect(() => {
    if (!conversation) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (view.document.querySelector(ESCAPE_LAYER_SELECTOR)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      endConversation(conversation);
    };
    view.addEventListener("keydown", onKeyDown, true);
    return () => view.removeEventListener("keydown", onKeyDown, true);
  }, [conversation, view]);

  const onDouble = useStableCallback(() => {
    if (conversation) return cutShort();
    // La voix se prépare : un second double Alt ne doit pas la couper avant son premier mot.
    if (reading === "loading" || pauseOrResumeReading() || !hasVoice()) return;
    const reply = lines.findLast((line) => isFinishedReply(line) && textOf(line).trim() !== "");
    if (reply) void readReply(reply);
    else toastManager.add({ type: "info", title: "No reply to read here yet" });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- écoute le clavier de la fenêtre tant que la session est à l'écran
  useEffect(
    () => (isHidden ? undefined : answerDoubleAlt(view, onDouble)),
    [isHidden, view, onDouble],
  );
  const hasHand = conversation !== null || (!running && isInFront && !isBackground);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- la session qui prend la main répond au double Alt
  useEffect(() => {
    if (hasHand && !isHidden) leadDoubleAlt(onDouble);
  }, [hasHand, isHidden, onDouble]);

  const orb: OrbState | null = isDictating
    ? phase === "recording"
      ? "listen"
      : phase === "preparing"
        ? "rest"
        : "think"
    : !conversation
      ? null
      : reading === "playing"
        ? "speak"
        : reading === "paused" || isAsking
          ? "rest"
          : isWorking || reading === "loading"
            ? "think"
            : "rest";
  const status =
    orb === "rest" && !isDictating
      ? reading === "paused"
        ? "Paused"
        : isAsking
          ? "Waiting for you"
          : STATUS.rest
      : STATUS[orb ?? "rest"];
  return (
    <VoiceStage
      state={orb}
      bottom={bottom}
      conversation={
        conversation && {
          status,
          action: orb === "listen" ? "Send now" : isReading ? "Stop speaking" : null,
          onAct: cutShort,
          onEnd: () => endConversation(conversation),
        }
      }
    />
  );
}
const noSubscription = () => () => {};
