// [Atlas] A35 : une question aux routes d'Atlas du serveur de ce PC.
import { readDesktopPrimaryBearerToken } from "../environments/primary/desktopAuth";
import { resolvePrimaryEnvironmentHttpUrl } from "../environments/primary/target";

export async function atlasRequest(
  route: string,
  params: Readonly<Record<string, string>> = {},
  init?: RequestInit,
) {
  const token = await readDesktopPrimaryBearerToken();
  const url = new URL(resolvePrimaryEnvironmentHttpUrl(route), window.location.href);
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
  return fetch(url, {
    ...init,
    headers: token ? { authorization: `Bearer ${token}` } : {},
    // Desktop sends its token without cookies, like A32: its CORS refuses credentials.
    credentials: token ? "omit" : "include",
  });
}
