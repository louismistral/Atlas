// [Atlas] A35 : `[[chemin]]` devient un lien cliquable dans les messages et les fichiers mis en forme. Le serveur
// trouve le fichier au clic, avec les mêmes règles que le graphe.
import type { ScopedThreadRef } from "@t3tools/contracts";
import type { ReactNode } from "react";

import { toastManager } from "../../components/ui/toast";
import { useRightPanelStore } from "../../rightPanelStore";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { findLinkedFile } from "./graphStore";
import { noteLinkHref } from "./noteLinks";

const slashed = (path: string) => path.replaceAll("\\", "/").replace(/\/$/, "");

export function NoteLink(props: {
  readonly target: string;
  /** Dossier du fichier qui porte le lien, et dossier d'où partent les fichiers du panneau latéral. */
  readonly from: string | undefined;
  readonly cwd: string | undefined;
  readonly threadRef: ScopedThreadRef | undefined;
  readonly children: ReactNode;
}) {
  const { target, from, cwd, threadRef, children } = props;
  const primary = usePrimaryEnvironmentId();
  if (!from || !cwd || !threadRef || threadRef.environmentId !== primary) return children;
  const open = async () => {
    const path = await findLinkedFile(from, target);
    if (path === null) {
      toastManager.add({ type: "error", title: `No file for [[${target}]]` });
      return;
    }
    const root = `${slashed(cwd)}/`;
    const inside = path.toLowerCase().startsWith(root.toLowerCase());
    useRightPanelStore.getState().openFile(threadRef, inside ? path.slice(root.length) : path);
  };
  return (
    <a
      href={noteLinkHref(target)}
      onClick={(event) => {
        event.preventDefault();
        void open();
      }}
    >
      {children}
    </a>
  );
}
