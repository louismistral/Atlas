// [Atlas] A35 : les fichiers et dossiers vus dans le panneau latéral d'un graphe, pour revenir en arrière et avancer.
export interface Trail {
  /** Chemins complets, du plus ancien au plus récent. */
  readonly paths: ReadonlyArray<string>;
  /** Celui qu'on regarde. */
  readonly at: number;
}
const LONGEST = 100;

/** On regarde `path`. Rien ne change si c'est déjà lui ; sinon ce qui était en avant est oublié, comme dans un navigateur. */
export function visit(trail: Trail | undefined, path: string): Trail {
  if (!trail) return { paths: [path], at: 0 };
  if (trail.paths[trail.at] === path) return trail;
  const paths = [...trail.paths.slice(0, trail.at + 1), path].slice(-LONGEST);
  return { paths, at: paths.length - 1 };
}
