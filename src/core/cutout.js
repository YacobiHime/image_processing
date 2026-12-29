/** 背景が残っている絵か。四すみと四辺がほとんど不透明なら、背景があるとみなす。 */
export function hasBackground({ data, w, h }) {
  let solid = 0, all = 0;
  const see = (x, y) => { all++; if (data[(y * w + x) * 4 + 3] > 128) solid++; };
  for (let x = 0; x < w; x++) { see(x, 0); see(x, h - 1); }
  for (let y = 0; y < h; y++) { see(0, y); see(w - 1, y); }
  return solid / all > .9;
}

/** ふちからつながった、ふちと似た色の所を透明にする。中にある同じ色は残る。 */
export function cutByEdge({ data, w, h }, tolerance = 28) {
  const out = new Uint8ClampedArray(data), seen = new Uint8Array(w * h), stack = [], refs = [];
  const edge = [];
  for (let x = 0; x < w; x++) edge.push(x, (h - 1) * w + x);
  for (let y = 0; y < h; y++) edge.push(y * w, y * w + w - 1);
  // ふちで多い色を、背景の色とする(人物がふちに触れていても巻き込まない)
  const bins = new Map();
  for (const i of edge) { const k = [0, 1, 2].map((c) => data[i * 4 + c] >> 4).join(), b = bins.get(k) ?? [0, 0, 0, 0]; b[0]++; for (let c = 0; c < 3; c++) b[c + 1] += data[i * 4 + c]; bins.set(k, b); }
  for (const b of bins.values()) if (b[0] / edge.length > .06) refs.push([b[1] / b[0], b[2] / b[0], b[3] / b[0]]);
  const t2 = tolerance * tolerance * 3;
  const like = (i) => refs.some((q) => (data[i * 4] - q[0]) ** 2 + (data[i * 4 + 1] - q[1]) ** 2 + (data[i * 4 + 2] - q[2]) ** 2 <= t2);
  const push = (i) => { if (!seen[i] && like(i)) { seen[i] = 1; stack.push(i); } };
  edge.forEach(push);
  while (stack.length) {
    const i = stack.pop(), x = i % w;
    out[i * 4 + 3] = 0;
    if (x) push(i - 1);
    if (x < w - 1) push(i + 1);
    if (i >= w) push(i - w);
    if (i < w * (h - 1)) push(i + w);
  }
  return out;
}
