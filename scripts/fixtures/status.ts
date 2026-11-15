import { coverage, isGated, listFixtures, REAL_SET_SIZE } from "../../tests/lib/fixtures";

/** B-03 progress: how much of the mixed real set exists, is reviewed, and what is still missing. */
const all = listFixtures();
const real = all.filter((f) => f.expected.origin === "real");
const c = coverage(all);

console.log(`Synthetic fixtures: ${all.length - real.length}`);
console.log(`Real fixtures: ${c.real} (${c.reviewed} reviewed, ${c.unreviewed} awaiting review)\n`);
for (const f of real) {
  console.log(
    `  ${isGated(f) ? "reviewed  " : "UNREVIEWED"}  ${f.name.padEnd(34)} ${(f.expected.category ?? "?").padEnd(16)} ${f.expected.fields.length} fields${f.isPrivate ? "  (private)" : ""}`,
  );
}
console.log(
  `\nCoverage of the required mixed set (reviewed only; target ${REAL_SET_SIZE.min}–${REAL_SET_SIZE.max} real fixtures):`,
);
for (const r of c.rows) {
  console.log(`  ${r.have >= r.min ? "ok " : "-- "} ${r.label.padEnd(36)} ${r.have}/${r.min}`);
}
console.log(
  `  ${c.reviewed >= REAL_SET_SIZE.min ? "ok " : "-- "} total reviewed real fixtures              ${c.reviewed}/${REAL_SET_SIZE.min}`,
);
console.log(c.complete ? "\nB-03 is complete." : "\nB-03 is not complete yet.");
process.exit(c.complete ? 0 : 1);
