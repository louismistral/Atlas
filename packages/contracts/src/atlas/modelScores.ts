// [Atlas] A38 : score d'intelligence et prix d'un modèle, relevés sur Artificial Analysis.
export interface ModelScore {
  /** Intelligence Index, sur 100, à l'effort où le modèle est le meilleur ; null : pas noté sur la version actuelle. */
  readonly intelligence: number | null;
  /** Ce qu'a coûté en moyenne une tâche de l'index, en dollars, au même effort. */
  readonly costPerTask: number | null;
  /** Prix de l'API, en dollars par million de tokens. */
  readonly inputPrice: number | null;
  readonly outputPrice: number | null;
}

/** Par identifiant de modèle, tel que le provider l'écrit. */
export type ModelScores = Readonly<Record<string, ModelScore>>;
