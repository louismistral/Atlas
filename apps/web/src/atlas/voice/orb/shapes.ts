// [Atlas] A39 : les formes de départ des orbes, calculées une seule fois.
export type Point = readonly [number, number, number];

/** Un hasard qui donne toujours la même suite : la même orbe à chaque ouverture. */
export function seeded(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const unit = ([x, y, z]: Point): Point => {
  const length = Math.hypot(x, y, z);
  return [x / length, y / length, z / length];
};

/** Une boule en triangles, tirée d'un icosaèdre et rendue irrégulière par `jitter`. */
export function triangleBall(splits: number, jitter: number, random: () => number) {
  const g = (1 + Math.sqrt(5)) / 2;
  let points: Point[] = (
    [
      [-1, g, 0],
      [1, g, 0],
      [-1, -g, 0],
      [1, -g, 0],
      [0, -1, g],
      [0, 1, g],
      [0, -1, -g],
      [0, 1, -g],
      [g, 0, -1],
      [g, 0, 1],
      [-g, 0, -1],
      [-g, 0, 1],
    ] as Point[]
  ).map(unit);
  let faces: Array<readonly [number, number, number]> = [
    [0, 11, 5],
    [0, 5, 1],
    [0, 1, 7],
    [0, 7, 10],
    [0, 10, 11],
    [1, 5, 9],
    [5, 11, 4],
    [11, 10, 2],
    [10, 7, 6],
    [7, 1, 8],
    [3, 9, 4],
    [3, 4, 2],
    [3, 2, 6],
    [3, 6, 8],
    [3, 8, 9],
    [4, 9, 5],
    [2, 4, 11],
    [6, 2, 10],
    [8, 6, 7],
    [9, 8, 1],
  ];
  for (let split = 0; split < splits; split++) {
    const middles = new Map<string, number>();
    const middle = (a: number, b: number) => {
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      let found = middles.get(key);
      if (found === undefined) {
        const [p, q] = [points[a]!, points[b]!];
        found = points.push(unit([p[0] + q[0], p[1] + q[1], p[2] + q[2]])) - 1;
        middles.set(key, found);
      }
      return found;
    };
    faces = faces.flatMap(([a, b, c]) => {
      const [ab, bc, ca] = [middle(a, b), middle(b, c), middle(c, a)];
      return [
        [a, ab, ca],
        [b, bc, ab],
        [c, ca, bc],
        [ab, bc, ca],
      ] as typeof faces;
    });
  }
  const around = () => (random() - 0.5) * jitter;
  points = points.map(([x, y, z]) => unit([x + around(), y + around(), z + around()]));
  const edges = new Map<string, readonly [number, number]>();
  for (const [a, b, c] of faces)
    for (const [p, q] of [
      [a, b],
      [b, c],
      [c, a],
    ] as const)
      edges.set(p < q ? `${p},${q}` : `${q},${p}`, [p, q]);
  return { points, faces, edges: [...edges.values()] };
}

/** `count` points répartis régulièrement sur la sphère. */
export function evenPoints(count: number): Point[] {
  const turn = Math.PI * (3 - Math.sqrt(5));
  return Array.from({ length: count }, (_, i) => {
    const y = 1 - ((i + 0.5) / count) * 2;
    const r = Math.sqrt(1 - y * y);
    return [Math.cos(turn * i) * r, y, Math.sin(turn * i) * r];
  });
}

/** Des cercles en segments : pour chaque bout, son angle puis les nombres de `ring`. */
export function rings(count: number, segments: number, ring: (index: number) => number[]) {
  const out: number[] = [];
  for (let index = 0; index < count; index++) {
    const own = ring(index);
    for (let segment = 0; segment < segments; segment++)
      for (const end of [segment, segment + 1]) out.push((end / segments) * Math.PI * 2, ...own);
  }
  return new Float32Array(out);
}
