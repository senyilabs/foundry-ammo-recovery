import { tally, plan } from "./ammo.js";

const MODULE_ID = "ammo-recovery";
const t = (key, data) => (data ? game.i18n.format(key, data) : game.i18n.localize(key));
const setting = (key) => game.settings.get(MODULE_ID, key);
const escape = (text) => foundry.utils.escapeHTML(text);
const rules = () => ({ share: setting("share"), missesOnly: setting("missesOnly"), thrownAll: setting("thrown") });

const tracked = (actor) => !!actor && (actor.hasPlayerOwner || setting("npcs"));

/* -------------------------------------------- */
/*  Counting shots                              */
/* -------------------------------------------- */

// The attack hook runs on the client that rolled, just before dnd5e takes the arrow off the sheet,
// so the item is still there to copy in case it was the last one.
async function onAttack(rolls, { subject, ammoUpdate }) {
  const actor = subject?.actor;
  const combat = game.combat;
  if (!ammoUpdate || !combat?.started || !actor?.isOwner || !tracked(actor)) return;
  if (!combat.combatants.some((c) => c.actor === actor)) return;
  const item = actor.items.get(ammoUpdate.id);
  if (!item) return;
  const data = item.toObject();
  delete data._id;
  const old = actor.getFlag(MODULE_ID, "spent");
  // Flags merge on update, so a tally from an older fight has to go before a new one starts.
  if (old && old.combat !== combat.id) await actor.unsetFlag(MODULE_ID, "spent");
  const spent = tally(old, {
    combat: combat.id,
    item: { id: item.id, name: item.name, img: item.img, data },
    thrown: item.id === subject.item.id,
    hit: rolls[0]?.isSuccess ?? undefined,
  });
  await actor.setFlag(MODULE_ID, "spent", spent);
}

/* -------------------------------------------- */
/*  After the fight                             */
/* -------------------------------------------- */

// When a combat ends, the GM posts one card per character who shot anything that can come back.
async function onCombatEnd(combat) {
  if (!game.users.activeGM?.isSelf) return;
  const actors = new Set(combat.combatants.map((c) => c.actor).filter(Boolean));
  for (const actor of actors) {
    const spent = actor.getFlag(MODULE_ID, "spent");
    if (spent?.combat !== combat.id) continue;
    const items = plan(spent, rules());
    if (!items.length) { await actor.unsetFlag(MODULE_ID, "spent"); continue; }
    if (setting("auto")) await pickUp(actor, combat.id);
    else await card(actor, combat.id, items);
  }
}

function card(actor, combatId, items) {
  const rows = items.map((p) => `<li style="display: flex; align-items: center; gap: 6px; margin: 4px 0">
    <img src="${p.img}" width="28" height="28" alt="" style="flex: none; border: none">
    <span>${t("AMMOREC.Card.Line", { item: escape(p.name), shots: p.shots, back: p.back })}</span></li>`).join("");
  return ChatMessage.implementation.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content: `<div class="ammo-recovery-card"><p>${t("AMMOREC.Card.Text", { name: escape(actor.name) })}</p><ul style="list-style: none; padding: 0; margin: 0 0 6px">${rows}</ul>
      <button type="button" data-ammo-recovery="${actor.uuid}" data-combat="${combatId}"><i class="fa-solid fa-hand" inert></i> ${t("AMMOREC.Card.Button")}</button></div>`,
    flags: { [MODULE_ID]: { actor: actor.uuid, combat: combatId } },
  });
}

// Puts the recovered items back on the sheet: onto the same stack, or as a new stack if the last
// one was used up. The tally is cleared first, so a second click finds nothing to pick up.
async function pickUp(actor, combatId) {
  const spent = actor.getFlag(MODULE_ID, "spent");
  if (spent?.combat !== combatId) return ui.notifications.info(t("AMMOREC.Already", { name: actor.name }));
  await actor.unsetFlag(MODULE_ID, "spent");
  const items = plan(spent, rules());
  const updates = [];
  const creates = [];
  for (const p of items) {
    const have = actor.items.get(p.id);
    if (have) updates.push({ _id: p.id, "system.quantity": (have.system.quantity ?? 0) + p.back });
    else creates.push(foundry.utils.mergeObject(p.data, { "system.quantity": p.back }, { inplace: false }));
  }
  if (updates.length) await actor.updateEmbeddedDocuments("Item", updates);
  if (creates.length) await actor.createEmbeddedDocuments("Item", creates);
  const list = items.map((p) => `${p.back} × ${escape(p.name)}`).join(", ");
  await ChatMessage.implementation.create({ speaker: ChatMessage.getSpeaker({ actor }), content: `<p>${t("AMMOREC.PickedUp", { name: escape(actor.name), items: list })}</p>` });
  return items;
}

/* -------------------------------------------- */
/*  Hooks                                       */
/* -------------------------------------------- */

Hooks.once("init", () => {
  game.settings.register(MODULE_ID, "share", {
    name: "AMMOREC.Settings.Share.Name", hint: "AMMOREC.Settings.Share.Hint",
    scope: "world", config: true, type: Number, default: 50, range: { min: 0, max: 100, step: 10 },
  });
  game.settings.register(MODULE_ID, "missesOnly", {
    name: "AMMOREC.Settings.MissesOnly.Name", hint: "AMMOREC.Settings.MissesOnly.Hint",
    scope: "world", config: true, type: Boolean, default: false,
  });
  game.settings.register(MODULE_ID, "thrown", {
    name: "AMMOREC.Settings.Thrown.Name", hint: "AMMOREC.Settings.Thrown.Hint",
    scope: "world", config: true, type: Boolean, default: true,
  });
  game.settings.register(MODULE_ID, "auto", {
    name: "AMMOREC.Settings.Auto.Name", hint: "AMMOREC.Settings.Auto.Hint",
    scope: "world", config: true, type: Boolean, default: false,
  });
  game.settings.register(MODULE_ID, "npcs", {
    name: "AMMOREC.Settings.Npcs.Name", hint: "AMMOREC.Settings.Npcs.Hint",
    scope: "world", config: true, type: Boolean, default: false,
  });
});

Hooks.once("ready", () => {
  if (game.system.id !== "dnd5e") return;
  game.modules.get(MODULE_ID).api = { pickUp };
  Hooks.on("dnd5e.rollAttackV2", onAttack);
  Hooks.on("deleteCombat", onCombatEnd);
});

// The card's button works for the character's owners and the GM, once.
Hooks.on("renderChatMessageHTML", (message, html) => {
  const button = html.querySelector("button[data-ammo-recovery]");
  if (!button) return;
  const actor = fromUuidSync(button.dataset.ammoRecovery);
  const open = actor?.isOwner && actor.getFlag(MODULE_ID, "spent")?.combat === button.dataset.combat;
  button.disabled = !open;
  button.addEventListener("click", async () => {
    button.disabled = true;
    await pickUp(actor, button.dataset.combat);
  });
});
