// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date -- lit la base locale d'une autre app.
// [Atlas] A35 : le vrai nom des pages Notion citées, et si c'est une base de données. L'app Notion de Windows garde ses
// pages dans une base SQLite : lue sans jamais y écrire, sans clé ni réseau. Sans l'app, ou si son format change, le
// nom reste celui écrit dans le markdown.
import * as NodePath from "node:path";

interface NotionName {
  readonly title: string;
  readonly isDatabase: boolean;
}
/** Une page renommée dans Notion change de nom ici au bout de ce temps. */
const KEPT_MS = 5 * 60_000;
let known = new Map<string, NotionName | null>();
let readAt = 0;

const DASHED = /^(.{8})(.{4})(.{4})(.{4})(.{12})$/;
/** Un texte de Notion : une suite de morceaux `[texte, style]`. */
const plainText = (parts: ReadonlyArray<readonly [string, ...unknown[]]> = []) =>
  parts
    .map(([text]) => text)
    .join("")
    .replaceAll("‣", "")
    .trim();

/** `ids` : sans tirets, comme dans `readLinks`. */
export async function nameNotionPages(
  ids: ReadonlyArray<string>,
  file = NodePath.join(process.env.APPDATA ?? "", "Notion", "notion.db"),
): Promise<ReadonlyMap<string, NotionName | null>> {
  if (ids.length === 0) return known;
  const isFresh = Date.now() - readAt < KEPT_MS;
  if (isFresh && ids.every((id) => known.has(id))) return known;
  const names = new Map(isFresh ? known : []);
  try {
    const { DatabaseSync } = await import("node:sqlite");
    const database = new DatabaseSync(file, { readOnly: true });
    try {
      const block = database.prepare(
        "select type, properties, collection_id from block where id = ?",
      );
      const collection = database.prepare("select name from collection where id = ?");
      for (const id of ids) {
        if (names.has(id)) continue;
        const uuid = id.replace(DASHED, "$1-$2-$3-$4-$5");
        const row = block.get(uuid);
        const isDatabase = row === undefined || String(row.type).startsWith("collection_view");
        if (!isDatabase) {
          const properties = JSON.parse(String(row.properties ?? "{}"));
          names.set(id, { title: plainText(properties.title), isDatabase });
          continue;
        }
        const named = collection.get(row === undefined ? uuid : (row.collection_id ?? uuid));
        const title = plainText(JSON.parse(String(named?.name ?? "[]")));
        names.set(id, row || named ? { title, isDatabase } : null);
      }
    } finally {
      database.close();
    }
  } catch {
    // Pas d'app Notion ici, ou un format qui a changé.
    for (const id of ids) if (!names.has(id)) names.set(id, null);
  }
  if (!isFresh) readAt = Date.now();
  known = names;
  return known;
}
