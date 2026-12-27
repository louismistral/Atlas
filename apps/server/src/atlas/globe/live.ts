// oxlint-disable effecttsgo/global-date, effecttsgo/global-timers -- une ligne ouverte tant que le globe est regardé.
// [Atlas] A36 : l'oreille du globe. Etsy ne peut pas joindre ce PC ; il prévient Tracklog, qui pousse l'alerte dans
// cette ligne (un canal Realtime). L'alerte ne dit rien d'autre que « va voir ».
export interface Line {
  readonly url: string;
  readonly topic: string;
}
const BEAT_MS = 25_000;
/** Plus personne ne regarde le globe : la ligne se ferme. */
const IDLE_MS = 90_000;
const RETRY_MS = 20_000;

/** `hear` va voir s'il y a du nouveau, et rend la ligne à garder ouverte. */
export function createEar(
  hear: () => Promise<Line | null>,
  connect: (url: string) => WebSocket = (url) => new WebSocket(url),
) {
  let socket: WebSocket | null = null;
  let [askedAt, triedAt] = [0, 0];

  const open = ({ url, topic }: Line) => {
    const line = connect(url);
    socket = line;
    let isAnswered = false;
    const name = `realtime:${topic}`;
    const send = (to: string, event: string, payload: object) =>
      line.send(JSON.stringify({ topic: to, event, payload, ref: "1", join_ref: "1" }));
    const close = () => {
      clearInterval(beat);
      if (socket === line) socket = null;
      line.close();
    };
    const beat = setInterval(() => {
      if (!isAnswered || Date.now() - askedAt > IDLE_MS) return close();
      isAnswered = false;
      send("phoenix", "heartbeat", {});
    }, BEAT_MS);
    line.addEventListener("open", () =>
      send(name, "phx_join", { config: { broadcast: { self: false }, private: false } }),
    );
    line.addEventListener("message", ({ data }) => {
      isAnswered = true;
      const { topic: from, event, payload } = JSON.parse(String(data));
      if (from !== name) return;
      if (event === "phx_error" || event === "phx_close" || payload?.status === "error") close();
      // À l'ouverture aussi : une alerte a pu passer juste avant.
      else if (event === "broadcast" || event === "phx_reply") void hear().catch(() => null);
    });
    line.addEventListener("error", close);
    line.addEventListener("close", close);
  };

  return {
    /** Le globe est regardé : ouvre la ligne, ou la garde. */
    keep: async () => {
      askedAt = Date.now();
      if (socket !== null || askedAt - triedAt < RETRY_MS) return;
      triedAt = askedAt;
      const line = await hear().catch(() => null);
      if (line !== null) open(line);
    },
  };
}
