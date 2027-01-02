import fs from 'node:fs';
const r = fs.readFileSync(process.argv[2], 'utf8').trim().split(/\r?\n/).map(JSON.parse);
const n = Number(process.argv[3] || 45);
const t = {};
for (const x of r)
  for (const [k, v] of x.top) {
    const a = (t[k] ??= [0, 0, 0]);
    v.forEach((y, i) => (a[i] += y));
  }
const C = Object.values(t).reduce((a, b) => a + b[1], 0);
console.log('total chars', C);
for (const [k, v] of Object.entries(t)
  .sort((a, b) => b[1][1] - a[1][1])
  .slice(0, n))
  console.log(v[0], Math.round(v[1] / v[0]), ((100 * v[1]) / C).toFixed(1) + '%', k);
const sp = { worker: {}, lead: {} };
for (const x of r)
  for (const w in sp)
    for (const [k, v] of Object.entries(x.split[w])) {
      const a = (sp[w][k] ??= [0, 0]);
      a[0] += v[0];
      a[1] += v[1];
    }
if (process.argv[4])
  for (const w in sp) {
    const T = Object.values(sp[w]).reduce((a, b) => a + b[1], 0),
      N = Object.values(sp[w]).reduce((a, b) => a + b[0], 0);
    console.log('\n' + w, 'calls', N, 'chars', T);
    for (const [k, v] of Object.entries(sp[w])
      .sort((a, b) => b[1][1] - a[1][1])
      .slice(0, 16))
      console.log(' ', k.padEnd(28), v[0], Math.round(v[1] / v[0]), ((100 * v[1]) / T).toFixed(1) + '%');
  }
