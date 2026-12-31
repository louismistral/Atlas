// [Atlas] A41 : les deux blocs du détail de session. Leurs `id` sont gardés dans les réglages : ne pas les renommer.
export const LOADED_ITEMS = [
  { id: "plugins", group: null, label: "Plugins", defaultVisible: true },
  { id: "skills", group: null, label: "Skills", defaultVisible: true },
] as const;

/** Un skill porte le nom de son dossier : `…/skills/atlas/SKILL.md` est `atlas`. */
export const skillName = (path: string) => path.split("/").at(-2) ?? path;
