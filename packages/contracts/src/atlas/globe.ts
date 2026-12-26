// [Atlas] A36 : ce que le serveur envoie au globe des commandes.

export interface GlobeShop {
  readonly id: string;
  readonly label: string;
}
export interface GlobeOrder {
  readonly id: string;
  readonly shop: string;
  /** Secondes depuis 1970. */
  readonly at: number;
  /** Code ISO du pays. */
  readonly country: string | null;
  /** Null quand le code postal est inconnu : le globe place la commande dans son pays. */
  readonly place: { readonly lat: number; readonly lon: number } | null;
  readonly value: number;
}
export type GlobeDay = readonly [
  shop: string,
  day: string,
  sales: number,
  revenue: number,
  profit: number,
];
export interface GlobeData {
  readonly shops: ReadonlyArray<GlobeShop>;
  readonly orders: ReadonlyArray<GlobeOrder>;
  readonly days: ReadonlyArray<GlobeDay>;
  /** Dernière lecture réussie, en millisecondes. */
  readonly checkedAt: number | null;
  readonly isChecking: boolean;
  /** `off` : aucune clé sur ce PC. `failed` : la dernière lecture a raté, les données sont celles d'avant. */
  readonly problem: "off" | "failed" | null;
}
