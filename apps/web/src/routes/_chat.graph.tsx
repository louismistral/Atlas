import { createFileRoute } from "@tanstack/react-router";

// [Atlas] A35 : l'adresse d'un graphe. `_chat.tsx` l'affiche dans la zone active, comme une session.
export const Route = createFileRoute("/_chat/graph")({
  validateSearch: (search: Record<string, unknown>) => ({
    folder: typeof search.folder === "string" ? search.folder : "",
  }),
  component: () => null,
});
