// [Atlas] A35 : une page et une base de données Notion, pareilles dans le graphe et dans ses menus.
/** Trois cylindres empilés, dans un carré de `DATABASE_SIDE`. */
export const DATABASE_SIDE = 24;
export const DATABASE_PATH =
  "M3 5a9 3 0 0 0 18 0a9 3 0 0 0-18 0v14a9 3 0 0 0 18 0V5M3 9.7a9 3 0 0 0 18 0M3 14.3a9 3 0 0 0 18 0";

export const NotionPageIcon = () => (
  <span
    aria-hidden
    className="flex size-3.5 items-center justify-center rounded-xs border border-current text-4xs leading-none font-bold"
  >
    N
  </span>
);
export const NotionDatabaseIcon = () => (
  <svg
    aria-hidden
    viewBox={`0 0 ${DATABASE_SIDE} ${DATABASE_SIDE}`}
    fill="none"
    className="size-3.5 stroke-current stroke-2"
  >
    <path d={DATABASE_PATH} />
  </svg>
);
