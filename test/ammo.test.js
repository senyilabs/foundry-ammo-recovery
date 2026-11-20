import { test } from "node:test";
import assert from "node:assert/strict";
import { tally, recoverable, plan } from "../scripts/ammo.js";

const arrows = { id: "a", name: "Arrows", img: "a.webp", data: { name: "Arrows" } };
const javelin = { id: "j", name: "Javelin", img: "j.webp", data: { name: "Javelin" } };

test("shots add up per item, with hits and misses", () => {
  let s;
  s = tally(s, { combat: "c1", item: arrows, thrown: false, hit: true });
  s = tally(s, { combat: "c1", item: arrows, thrown: false, hit: false });
  s = tally(s, { combat: "c1", item: arrows, thrown: false, hit: undefined });
  s = tally(s, { combat: "c1", item: javelin, thrown: true, hit: true });
  assert.deepEqual(s.items.a, { name: "Arrows", img: "a.webp", data: { name: "Arrows" }, thrown: false, shots: 3, hits: 1, misses: 1 });
  assert.equal(s.items.j.shots, 1);
  assert.equal(s.items.j.thrown, true);
});

test("a new combat starts a new tally", () => {
  const old = tally(undefined, { combat: "c1", item: arrows, thrown: false });
  const s = tally(old, { combat: "c2", item: javelin, thrown: true });
  assert.equal(s.combat, "c2");
  assert.deepEqual(Object.keys(s.items), ["j"]);
});

test("half the ammunition comes back, rounded down", () => {
  assert.equal(recoverable({ shots: 7, hits: 3 }), 3);
  assert.equal(recoverable({ shots: 1, hits: 0 }), 0);
  assert.equal(recoverable({ shots: 7, hits: 3 }, { share: 100 }), 7);
});

test("only misses count when hits break", () => {
  assert.equal(recoverable({ shots: 7, hits: 3 }, { missesOnly: true }), 2);
  assert.equal(recoverable({ shots: 7, hits: 3 }, { missesOnly: true, share: 100 }), 4);
});

test("thrown weapons all come back unless they follow the ammo rule", () => {
  assert.equal(recoverable({ thrown: true, shots: 3, hits: 3 }), 3);
  assert.equal(recoverable({ thrown: true, shots: 3, hits: 0 }, { thrownAll: false }), 1);
});

test("the plan leaves out what rounds down to nothing", () => {
  let s = tally(undefined, { combat: "c", item: arrows, thrown: false });
  s = tally(s, { combat: "c", item: javelin, thrown: true });
  assert.deepEqual(plan(s, {}).map((p) => [p.id, p.back]), [["j", 1]]);
});
