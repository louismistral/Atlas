import { createFileRoute } from "@tanstack/react-router";

// [Atlas] A36 : l'adresse du globe des commandes. `_chat.tsx` l'affiche dans la zone active, comme une session.
export const Route = createFileRoute("/_chat/globe")({ component: () => null });
