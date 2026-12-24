// [Atlas] A35 : repère les `[[chemin]]` d'un texte Markdown, pour en faire des liens. Logique pure.
const NOTE_LINK = /!?\[\[([^\]\n|#]+)([^\]\n|]*)(?:\|([^\]\n]+))?\]\]/g;
// Une ancre de la page : le nettoyage du Markdown la laisse passer.
const HREF = "#atlas-note:";
export const noteLinkHref = (target: string) => HREF + encodeURIComponent(target);

/** Les `[[liens]]` d'un texte, et le texte entre eux ; null s'il n'y en a pas. */
export function splitNoteLinks(text: string) {
  if (!text.includes("[[")) return null;
  const parts: Array<string | { readonly href: string; readonly label: string }> = [];
  let end = 0;
  for (const match of text.matchAll(NOTE_LINK)) {
    const [all, path, heading, label] = match;
    if (match.index > end) parts.push(text.slice(end, match.index));
    parts.push({ href: noteLinkHref(path!.trim()), label: label ?? path! + heading! });
    end = match.index + all.length;
  }
  if (parts.length === 0) return null;
  if (end < text.length) parts.push(text.slice(end));
  return parts;
}
export const noteLinkTarget = (href: string | undefined) =>
  href?.startsWith(HREF) ? decodeURIComponent(href.slice(HREF.length)) : null;
