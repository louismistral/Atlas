// [Atlas] A36 : la caisse enregistreuse d'une commande qui arrive, choisie par Louis.
// « Cash Register Purchase », https://freesound.org/s/209578/, domaine public (CC0).
import orderUrl from "./order.mp3?url";

export function playOrderSound() {
  void new Audio(orderUrl).play().catch(() => undefined);
}
