// End-to-end check in the victory-test world: "Player A" shoots in a fight the GM "Tester" runs.
// Run from this folder with Foundry up: node dev/ammo-check.mjs
import { chromium } from "playwright-core";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
setTimeout(() => { console.log("FAIL  watchdog: stuck for 4 minutes"); process.exit(1); }, 240000);
const b = await chromium.launch();
const errs = [];
async function login(name) {
  const p = await (await b.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
  p.on("pageerror", (e) => errs.push(`${name} pageerror: ${e.message}`));
  p.on("console", (m) => { if (m.type() === "error" && !/404/.test(m.text())) errs.push(`${name} console: ${m.text().slice(0, 400)}`); });
  let id;
  for (let tries = 0; !id && tries < 20; tries++) {
    if (tries) await sleep(3000);
    await p.goto("http://localhost:30000/join", { waitUntil: "networkidle" });
    id = await p.evaluate((n) => [...document.querySelectorAll("select[name=userId] option")].find((o) => o.textContent.trim() === n)?.value, name);
  }
  await p.selectOption("select[name=userId]", id);
  await p.click("button[name=join]");
  await p.waitForFunction(() => globalThis.game?.ready === true, null, { timeout: 60000 });
  return p;
}
const check = (label, ok, detail = "") => console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? "  " + JSON.stringify(detail) : ""}`);

let gm = await login("Tester");
await gm.evaluate(async () => {
  const config = game.settings.get("core", "moduleConfiguration");
  if (!config["ammo-recovery"]) await game.settings.set("core", "moduleConfiguration", { ...config, "ammo-recovery": true });
});
await gm.evaluate(() => game.socket.emit("reload"));
await sleep(1500);
await gm.close();
gm = await login("Tester");
await sleep(2000);
check("module active", await gm.evaluate(() => game.modules.get("ammo-recovery")?.active));

const ids = await gm.evaluate(async () => {
  for (const [k, v] of Object.entries({ share: 50, missesOnly: false, thrown: true, auto: false, npcs: false })) await game.settings.set("ammo-recovery", k, v);
  for (const c of game.combats.contents) await c.delete();
  for (const s of game.scenes.filter((s) => s.getFlag("world", "arTest"))) await s.delete();
  for (const a of game.actors.filter((a) => a.getFlag("world", "arTest"))) await a.delete();
  for (const m of game.messages.contents) await m.delete();
  const find = async (name) => {
    for (const pack of game.packs.filter((p) => p.documentName === "Item" && p.metadata.packageName === "dnd5e")) {
      const entry = pack.index.find((e) => e.name === name);
      if (entry) return (await pack.getDocument(entry._id)).toObject();
    }
    throw new Error("not in dnd5e packs: " + name);
  };
  const a = game.users.getName("Player A");
  const aldric = await Actor.create({ name: "Aldric", type: "character", ownership: { default: 0, [a.id]: 3 }, flags: { world: { arTest: true } } });
  const bow = await find("Longbow"), arrows = await find("Arrows"), javelin = await find("Javelin");
  arrows.system.quantity = 10; arrows.system.uses = { ...(arrows.system.uses ?? {}), autoDestroy: true };
  javelin.system.quantity = 3;
  await aldric.createEmbeddedDocuments("Item", [bow, arrows, javelin]);
  const scene = await Scene.create({ name: "Ammo test", flags: { world: { arTest: true } }, width: 1000, height: 1000, grid: { size: 100 }, tokenVision: false });
  await scene.createEmbeddedDocuments("Token", [{ ...(await aldric.getTokenDocument({ x: 100, y: 100 })).toObject() }]);
  await scene.activate();
  const by = (type, sub) => aldric.items.find((i) => i.type === type && (!sub || i.system.type?.value === sub));
  return { actor: aldric.id, bow: by("weapon", "martialR")?.id, arrows: by("consumable", "ammo")?.id, javelin: aldric.items.find((i) => i.name === "Javelin")?.id };
});
check("setup found the longbow, arrows and javelins", !!(ids.bow && ids.arrows && ids.javelin), ids);
const pa = await login("Player A");
await sleep(2000);

const fight = () => gm.evaluate(async ({ actor }) => {
  const token = canvas.scene.tokens.find((t) => t.actorId === actor);
  const combat = await Combat.create({ scene: canvas.scene.id, active: true });
  await combat.createEmbeddedDocuments("Combatant", [{ tokenId: token.id, sceneId: canvas.scene.id, actorId: actor }]);
  await combat.startCombat();
  return combat.id;
}, ids);
const shoot = (n, { target = 10, thrown = false } = {}) => pa.evaluate(async ({ ids, n, target, thrown }) => {
  const actor = game.actors.get(ids.actor);
  const item = actor.items.get(thrown ? ids.javelin : ids.bow);
  const attack = item.system.activities.getByType("attack")[0];
  for (let i = 0; i < n; i++) {
    const config = thrown ? { attackMode: "thrown", target } : { ammunition: actor.items.find((x) => x.name === "Arrows")?.id, target };
    await attack.rollAttack(config, { configure: false }, { create: false });
  }
}, { ids, n, target, thrown });
const state = () => gm.evaluate(({ actor }) => {
  const a = game.actors.get(actor);
  const q = (name) => a.items.filter((i) => i.name === name).reduce((s, i) => s + i.system.quantity, 0);
  return { arrows: q("Arrows"), javelins: q("Javelin"), spent: a.getFlag("ammo-recovery", "spent") ?? null };
}, ids);

/* Outside combat nothing is counted. */
await shoot(1);
await sleep(800);
let s = await state();
check("shots outside combat aren't counted", s.arrows === 9 && s.spent === null, s);

/* A fight: 7 arrows, 2 javelins. */
const c1 = await fight();
await sleep(800);
await shoot(7);
await shoot(2, { thrown: true });
await sleep(1000);
s = await state();
const tallied = s.spent?.items ?? {};
check("shots are counted per item", s.arrows === 2 && s.javelins === 1 && tallied[ids.arrows]?.shots === 7 && tallied[ids.javelin]?.shots === 2 && tallied[ids.javelin]?.thrown === true, s);
await gm.evaluate((id) => game.combats.get(id).delete(), c1);
await sleep(1500);
const cardText = await pa.evaluate(() => {
  const m = game.messages.contents.find((m) => m.getFlag("ammo-recovery", "actor"));
  return m && { text: m.content.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(), disabled: document.querySelector(`[data-message-id="${m.id}"] button[data-ammo-recovery]`)?.disabled };
});
check("card posted when combat ends, with a live button for the player", !!cardText && cardText.disabled === false, cardText);
await pa.evaluate(() => document.querySelector("button[data-ammo-recovery]").click());
await sleep(1500);
s = await state();
check("half the arrows and all javelins come back", s.arrows === 2 + 3 && s.javelins === 3 && s.spent === null, s);
check("button can't be used twice", await pa.evaluate(() => document.querySelector("button[data-ammo-recovery]").disabled));
await pa.evaluate(({ actor, c1 }) => game.modules.get("ammo-recovery").api.pickUp(game.actors.get(actor), c1), { ...ids, c1 });
await sleep(800);
check("picking up again adds nothing", (await state()).arrows === 5);
await pa.screenshot({ path: "dev/chat.png" });

/* The last arrows: the stack is used up and comes back as a new one. */
await gm.evaluate(({ actor }) => game.actors.get(actor).items.find((i) => i.name === "Arrows").update({ "system.quantity": 2 }), ids);
const c2 = await fight();
await sleep(800);
await shoot(2);
await sleep(1000);
s = await state();
check("last arrow used up the stack", s.arrows === 0, s);
await gm.evaluate((id) => game.combats.get(id).delete(), c2);
await sleep(1500);
await pa.evaluate(() => [...document.querySelectorAll("button[data-ammo-recovery]")].at(-1).click());
await sleep(1500);
check("a used-up stack comes back as a new one", (await state()).arrows === 1, await state());

/* Only misses, everything back, picked up without asking. */
await gm.evaluate(async ({ actor }) => {
  for (const [k, v] of Object.entries({ share: 100, missesOnly: true, auto: true })) await game.settings.set("ammo-recovery", k, v);
  game.actors.get(actor).items.find((i) => i.name === "Arrows").update({ "system.quantity": 10 });
}, ids);
const c3 = await fight();
await sleep(800);
await shoot(6, { target: 15 });
await sleep(1000);
s = await state();
const hits = s.spent?.items ? Object.values(s.spent.items)[0].hits : NaN;
await gm.evaluate((id) => game.combats.get(id).delete(), c3);
await sleep(2000);
const after = await state();
check("only missed arrows come back, without a button", after.arrows === 4 + (6 - hits) && after.spent === null, { hits, after });

check("no errors in the browser", errs.length === 0, errs.slice(0, 5));
await b.close();
process.exit(0);
