/**
 * SOCKETLIB TOKEN MOVER
 * ---------------------
 * Lets macros run by players do the token changes only a GM may make:
 * move a token they don't own, place a new token, and remove one.
 * Also gives macros a location picker, in place of Warp Gate's crosshairs,
 * and spell areas (Regions) that roll saves, deal damage or heal creatures
 * that enter them or start or end their turn in them.
 *
 * Requires: SocketLib, and a GM logged in for the GM-side functions.
 *
 * Use from a macro:
 *   const api = game.modules.get("socketlib-token-mover").api;
 *   const spot = await api.pickLocation({ origin: token.center, range: 30, icon: token.document.texture.src });
 *   if (spot) await api.moveToken(target, spot);
 *   const uuid = await api.spawnToken(actor, spot);
 *   await api.dismissToken(uuid);
 *   const area = await api.createArea({ kind: "save-damage", center: spot, radius: 5, ... });
 */

const MODULE_ID = "socketlib-token-mover";
const LOG = "[SocketLib Token Mover]";
let tokenMoverSocket;

Hooks.once("socketlib.ready", () => {
  tokenMoverSocket = socketlib.registerModule(MODULE_ID);
  tokenMoverSocket.register("moveTokenAsGM", moveTokenAsGM);
  tokenMoverSocket.register("spawnTokenAsGM", spawnTokenAsGM);
  tokenMoverSocket.register("dismissTokenAsGM", dismissTokenAsGM);
  tokenMoverSocket.register("createAreaAsGM", createAreaAsGM);
  tokenMoverSocket.register("moveAreaAsGM", moveAreaAsGM);
  tokenMoverSocket.register("deleteAreaAsGM", deleteAreaAsGM);

  const mod = game.modules.get(MODULE_ID);
  mod.tokenMoverSocket = tokenMoverSocket; // kept for macros written for 1.0
  mod.api = {
    pickLocation, moveToken, spawnToken, dismissToken,
    createArea, moveArea, deleteArea, findArea,
    handleAreaEvent // called by the areas' own Region behavior; not for macros
  };
  console.log(`${LOG} Ready.`);
});

/**
 * Put a token at (x, y) instantly. Foundry v13+ moves it with the "displace" action,
 * which skips the movement animation and ruler; v12 falls back to a plain update.
 */
async function placeAt(doc, x, y) {
  if (typeof doc.move === "function" && CONFIG.Token.movement?.actions?.displace) {
    return doc.move({ x, y, action: "displace" }, { showRuler: false });
  }
  return doc.update({ x, y }, { animate: false });
}

/* -------------------------------------------- */
/*  Functions that run on the GM's client       */
/* -------------------------------------------- */

/** Move a token so its top-left corner is at (x, y). */
async function moveTokenAsGM(tokenUuid, x, y) {
  const doc = await fromUuid(tokenUuid);
  if (!doc) {
    console.warn(`${LOG} Token not found: ${tokenUuid}`);
    return false;
  }
  await placeAt(doc, x, y);
  return true;
}

/**
 * Place a token for a world actor, centred on (x, y).
 * @param {object} data
 * @param {string} data.actorUuid  A world actor's UUID.
 * @param {number} data.x          Centre of the new token, in pixels.
 * @param {number} data.y
 * @param {string} [data.sceneId]  Defaults to the scene the GM is viewing.
 * @param {object} [data.tokenData] Changes to the token, such as name or texture.
 * @param {string} [data.ownerId]  A user to give owner permission over the new token.
 * @returns {Promise<string|null>} The new token's UUID.
 */
async function spawnTokenAsGM({ actorUuid, x, y, sceneId, tokenData = {}, ownerId } = {}) {
  const actor = await fromUuid(actorUuid);
  if (!actor || actor.pack) {
    console.warn(`${LOG} spawnToken needs an actor in the world, not ${actorUuid}`);
    return null;
  }
  const scene = sceneId ? game.scenes.get(sceneId) : canvas.scene;
  if (!scene) return null;

  const doc = await actor.getTokenDocument(tokenData);
  const data = doc.toObject();
  const size = scene.grid.size;
  data.x = Math.round(x - (data.width * size) / 2);
  data.y = Math.round(y - (data.height * size) / 2);
  if (ownerId && !data.actorLink) {
    data.delta ??= {};
    data.delta.ownership = { ...(actor.ownership ?? {}), [ownerId]: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER };
  }
  const [created] = await scene.createEmbeddedDocuments("Token", [data]);
  return created?.uuid ?? null;
}

/** Remove a token. */
async function dismissTokenAsGM(tokenUuid) {
  const doc = await fromUuid(tokenUuid);
  if (!doc) return false;
  await doc.delete();
  return true;
}

/* -------------------------------------------- */
/*  API for macros                              */
/* -------------------------------------------- */

function asTokenDocument(token) {
  if (!token) return null;
  if (typeof token === "string") return fromUuidSync(token);
  return token.document ?? token;
}

function needGM() {
  if (game.users.activeGM) return true;
  ui.notifications.error("A GM needs to be logged in to do that.");
  return false;
}

/**
 * Move a token so it is centred on a point, such as the one pickLocation returns.
 * Players can move tokens they don't own; the GM's client makes the change.
 * @param {Token|TokenDocument|string} token  A token, its document or its UUID.
 * @param {{x:number, y:number}} center
 */
async function moveToken(token, center) {
  const doc = asTokenDocument(token);
  if (!doc) return false;
  const size = doc.parent.grid.size;
  const x = Math.round(center.x - (doc.width * size) / 2);
  const y = Math.round(center.y - (doc.height * size) / 2);
  if (doc.isOwner) {
    await placeAt(doc, x, y);
    return true;
  }
  if (!needGM()) return false;
  return tokenMoverSocket.executeAsGM("moveTokenAsGM", doc.uuid, x, y);
}

/**
 * Place a token for a world actor, centred on a point. The user who runs it
 * becomes the token's owner, so a player can move their own summon.
 * @param {Actor|string} actor  A world actor or its UUID.
 * @param {{x:number, y:number}} center
 * @param {object} [tokenData]  Changes to the token, such as { name: "Healing Spirit" }.
 * @returns {Promise<string|null>} The new token's UUID, to pass to dismissToken later.
 */
async function spawnToken(actor, center, tokenData = {}) {
  const actorUuid = typeof actor === "string" ? actor : actor?.uuid;
  if (!actorUuid || !needGM()) return null;
  return tokenMoverSocket.executeAsGM("spawnTokenAsGM", {
    actorUuid, x: center.x, y: center.y, sceneId: canvas.scene?.id, tokenData, ownerId: game.user.id
  });
}

/** Remove a token, such as one spawnToken placed. */
async function dismissToken(token) {
  const doc = asTokenDocument(token);
  if (!doc) return false;
  if (doc.canUserModify?.(game.user, "delete")) {
    await doc.delete();
    return true;
  }
  if (!needGM()) return false;
  return tokenMoverSocket.executeAsGM("dismissTokenAsGM", doc.uuid);
}

/**
 * Let the user click a spot on the map.
 * Left-click chooses; right-click or Escape cancels.
 * @param {object} [options]
 * @param {{x:number, y:number}} [options.origin]  Centre of the range limit, such as the caster's token.center.
 * @param {number} [options.range]   Furthest distance allowed, in scene units (feet for most D&D maps).
 * @param {number} [options.size=1]  Size of the preview, in grid squares.
 * @param {string} [options.icon]    Image to show at the cursor, such as a token's texture.
 * @param {string} [options.label]   Shown in the notification while choosing.
 * @param {boolean} [options.snap=true] Snap to the grid.
 * @returns {Promise<{x:number, y:number}|null>} The centre of the chosen spot, or null if cancelled.
 */
function pickLocation({ origin = null, range = null, size = 1, icon = null, label = "Choose a location", snap = true } = {}) {
  return new Promise(resolve => {
    const gridSize = canvas.grid.size;
    const layer = canvas.controls;
    const preview = new PIXI.Container();
    const ring = new PIXI.Graphics();
    const limit = new PIXI.Graphics();
    preview.addChild(ring);
    if (icon) {
      const sprite = PIXI.Sprite.from(icon);
      sprite.anchor.set(0.5);
      sprite.width = sprite.height = gridSize * size;
      sprite.alpha = 0.6;
      preview.addChild(sprite);
    }
    const limited = origin && range;
    if (limited) {
      const radius = (range / canvas.dimensions.distance) * gridSize;
      limit.lineStyle(3, 0x9b59ff, 0.8).beginFill(0x9b59ff, 0.06).drawCircle(origin.x, origin.y, radius).endFill();
    }
    layer.addChild(limit, preview);
    preview.visible = false;
    ui.notifications.info(`${label}: left-click to choose, right-click or Escape to cancel.`);

    const pointOf = event => {
      const p = event.getLocalPosition(canvas.stage);
      if (!snap) return { x: p.x, y: p.y };
      const mode = size % 2 ? CONST.GRID_SNAPPING_MODES.CENTER : CONST.GRID_SNAPPING_MODES.VERTEX;
      return canvas.grid.getSnappedPoint(p, { mode });
    };
    const inRange = p => !limited || canvas.grid.measurePath([origin, p]).distance <= range;

    const onMove = event => {
      const p = pointOf(event);
      preview.visible = true;
      preview.position.set(p.x, p.y);
      const color = inRange(p) ? 0x33cc66 : 0xcc3333;
      ring.clear().lineStyle(3, color, 0.9).drawRect(-gridSize * size / 2, -gridSize * size / 2, gridSize * size, gridSize * size);
    };
    const onDown = event => {
      event.stopPropagation();
      if (event.button === 2) return finish(null);
      if (event.button !== 0) return;
      const p = pointOf(event);
      if (!inRange(p)) return ui.notifications.warn("That spot is out of range.");
      finish(p);
    };
    const onKey = event => {
      if (event.key === "Escape") {
        event.stopPropagation();
        finish(null);
      }
    };
    const onMenu = event => event.preventDefault();

    function finish(result) {
      canvas.stage.off("pointermove", onMove);
      canvas.stage.removeEventListener("pointerdown", onDown, { capture: true });
      window.removeEventListener("keydown", onKey, { capture: true });
      canvas.app.view.removeEventListener("contextmenu", onMenu);
      limit.destroy();
      preview.destroy({ children: true });
      resolve(result);
    }

    canvas.stage.on("pointermove", onMove);
    canvas.stage.addEventListener("pointerdown", onDown, { capture: true });
    window.addEventListener("keydown", onKey, { capture: true });
    canvas.app.view.addEventListener("contextmenu", onMenu);
  });
}

/* -------------------------------------------- */
/*  Spell areas                                 */
/* -------------------------------------------- */

/*
 * An area is a Region with one "Execute Script" behavior. The behavior's script is
 * always AREA_SOURCE below, so no script written by a player ever runs on the GM's
 * client: a player's macro only sends the numbers (DC, damage formula and so on), and
 * the GM's client builds the Region. Only the GM's client acts on an area's events.
 *
 * Kinds:
 *  "save-damage"  Each creature makes a saving throw and takes damage, half or none on a success.
 *  "heal"         Heals creatures, a set number of times, then removes itself.
 * Triggers: "enter" (a creature enters, or the area is placed or moved onto it),
 *  "turnStart" and "turnEnd" (a creature starts or ends its turn in it).
 * In combat, each creature is affected at most once per turn.
 */

const AREA_SOURCE = `return game.modules.get("${MODULE_ID}")?.api?.handleAreaEvent(region, event);`;
const AREA_KINDS = ["save-damage", "heal"];
const AREA_TRIGGERS = {
  enter: "TOKEN_ENTER",
  turnStart: "TOKEN_TURN_START",
  turnEnd: "TOKEN_TURN_END"
};

/** Feet (scene units) to pixels. */
function unitsToPixels(scene, units) {
  return (units / scene.grid.distance) * scene.grid.size;
}

function cleanFormula(formula) {
  const text = String(formula ?? "").trim();
  return text && Roll.validate(text) ? text : null;
}

/**
 * Build and create an area's Region. Runs on the GM's client.
 * @param {string} sceneId
 * @param {object} options  See createArea.
 * @returns {Promise<string|null>} The Region's UUID.
 */
async function createAreaAsGM(sceneId, options = {}) {
  const userId = this?.socketdata?.userId ?? game.user.id;
  const scene = game.scenes.get(sceneId);
  if (!scene) return null;
  const {
    kind, center, radius = 5, attachTo = null, name, color = "#9b59ff",
    top = null, bottom = null, triggers = ["enter"], concentration = null,
    ability = "con", dc = 10, formula, damageType = "force", onSave = "half",
    uses = 1, alliesOnly = true, disposition = null, skipFull = true,
    exclude = ["undead", "construct"], endWith = []
  } = options;
  if (!AREA_KINDS.includes(kind)) return warn(`Unknown area kind: ${kind}`);
  const roll = cleanFormula(formula);
  if (!roll) return warn(`Not a valid roll formula: ${formula}`);
  const events = [...new Set(triggers)].map(t => CONST.REGION_EVENTS[AREA_TRIGGERS[t]]).filter(Boolean);
  if (!events.length) return warn("An area needs at least one trigger.");

  // An area that follows a token is centred on it.
  let anchor = null;
  if (attachTo) {
    anchor = await fromUuid(attachTo);
    if (!anchor || anchor.parent !== scene) return warn("The token to attach the area to isn't on this scene.");
  }
  const point = anchor ? anchor.object?.center ?? {
    x: anchor.x + (anchor.width * scene.grid.size) / 2,
    y: anchor.y + (anchor.height * scene.grid.size) / 2
  } : center;
  if (!Number.isFinite(point?.x) || !Number.isFinite(point?.y)) return warn("An area needs a centre point.");

  const label = String(name || "Spell area").slice(0, 80);
  const area = {
    kind, label, createdBy: userId,
    formula: roll,
    ...(kind === "save-damage" ? {
      ability: String(ability), dc: Number(dc) || 10, damageType: String(damageType),
      onSave: onSave === "none" ? "none" : "half"
    } : {
      uses: Math.max(1, Math.floor(Number(uses) || 1)), alliesOnly: !!alliesOnly,
      disposition: Number.isFinite(disposition) ? disposition : null,
      skipFull: !!skipFull, exclude: [].concat(exclude).map(String)
    }),
    endWith: await ownedTokens(endWith, userId),
    ignore: anchor ? [anchor.uuid] : [],
    follow: anchor?.uuid ?? null,
    concentration: await ownedEffect(concentration, userId)
  };

  const data = {
    name: label,
    color,
    shapes: [{ type: "circle", x: point.x, y: point.y, radius: unitsToPixels(scene, Number(radius) || 5) }],
    elevation: { bottom: Number.isFinite(bottom) ? bottom : null, top: Number.isFinite(top) ? top : null },
    behaviors: [{ type: "executeScript", name: label, system: { events, source: AREA_SOURCE } }],
    flags: { [MODULE_ID]: { area } }
  };
  if (CONST.REGION_VISIBILITY?.ALWAYS !== undefined) data.visibility = CONST.REGION_VISIBILITY.ALWAYS;

  const [region] = await scene.createEmbeddedDocuments("Region", [data]);
  if (!region) return null;

  return region.uuid;
}

/**
 * The UUID of a concentration effect, if the user owns the actor it's on,
 * so a player can't tie their area to someone else's concentration.
 */
async function ownedEffect(uuid, userId) {
  if (!uuid) return null;
  const effect = await fromUuid(uuid);
  const user = game.users.get(userId);
  return effect?.parent?.testUserPermission?.(user, "OWNER") ? effect.uuid : null;
}

/** The token UUIDs in a list that the user owns, so a player can only end their own tokens. */
async function ownedTokens(uuids, userId) {
  const user = game.users.get(userId);
  const owned = [];
  for (const uuid of [].concat(uuids ?? []).map(String)) {
    const doc = await fromUuid(uuid);
    if (doc?.documentName === "Token" && doc.testUserPermission(user, "OWNER")) owned.push(doc.uuid);
  }
  return owned;
}

/**
 * When concentration ends, remove the areas tied to it, and anything they were to
 * remove when they ended (such as a summoned spirit). dnd5e's own list of what ends
 * with concentration doesn't take Regions or summoned tokens.
 */
Hooks.on("deleteActiveEffect", async effect => {
  if (!game.users.activeGM?.isSelf) return;
  for (const scene of game.scenes) {
    const regions = scene.regions.filter(r => r.getFlag(MODULE_ID, "area")?.concentration === effect.uuid);
    for (const region of regions) await endArea(region);
  }
});

/**
 * Keep an area centred on the token it follows. The area moves once the token has
 * finished its move, so it doesn't jump ahead of the token.
 */
const following = new Set();
Hooks.on("updateToken", async (tokenDoc, changes) => {
  if (!game.users.activeGM?.isSelf) return;
  if (!["x", "y", "width", "height"].some(k => k in changes)) return;
  const followers = () => tokenDoc.parent?.regions.filter(r => r.getFlag(MODULE_ID, "area")?.follow === tokenDoc.uuid) ?? [];
  if (!followers().length || following.has(tokenDoc.uuid)) return;
  following.add(tokenDoc.uuid);
  try {
    // Wait until the token stops, including moves made one after another. Give up
    // after ten seconds, in case an animation never finishes.
    const giveUp = Date.now() + 10000;
    let promise;
    while ((promise = tokenDoc.object?.movementAnimationPromise) && Date.now() < giveUp) {
      await Promise.race([promise, new Promise(r => setTimeout(r, giveUp - Date.now()))]);
      if (tokenDoc.object?.movementAnimationPromise === promise) break;
    }
    const size = tokenDoc.parent.grid.size;
    const x = tokenDoc.x + (tokenDoc.width * size) / 2;
    const y = tokenDoc.y + (tokenDoc.height * size) / 2;
    for (const region of followers()) {
      const shapes = region.toObject().shapes.map(s => (s.type === "circle" ? { ...s, x, y } : s));
      await region.update({ shapes });
    }
  } finally {
    following.delete(tokenDoc.uuid);
  }
});

/** Remove an area and the tokens it was to take with it. */
async function endArea(region) {
  const area = region.getFlag(MODULE_ID, "area") ?? {};
  for (const uuid of area.endWith ?? []) await (await fromUuid(uuid))?.delete();
  if (region.parent?.regions.has(region.id)) await region.delete();
}

/** Whether a user may move or remove an area: a GM, or the user who made it. */
function mayChangeArea(region, userId) {
  const user = game.users.get(userId);
  return !!(user?.isGM || region?.getFlag(MODULE_ID, "area")?.createdBy === userId);
}

/** Centre an area on a new point. Runs on the GM's client. */
async function moveAreaAsGM(regionUuid, x, y) {
  const userId = this?.socketdata?.userId ?? game.user.id;
  const region = await fromUuid(regionUuid);
  if (!region || !mayChangeArea(region, userId)) return false;
  const shapes = region.toObject().shapes.map(s => (s.type === "circle" ? { ...s, x, y } : s));
  await region.update({ shapes });
  return true;
}

/** Remove an area. Runs on the GM's client. */
async function deleteAreaAsGM(regionUuid) {
  const userId = this?.socketdata?.userId ?? game.user.id;
  const region = await fromUuid(regionUuid);
  if (!region || !mayChangeArea(region, userId)) return false;
  await endArea(region);
  return true;
}

function warn(message) {
  console.warn(`${LOG} ${message}`);
  return null;
}

/**
 * Create a spell area on the current scene, through the GM's client.
 * @param {object} options
 * @param {"save-damage"|"heal"} options.kind
 * @param {{x:number, y:number}} [options.center]  Centre point, such as one pickLocation returns.
 * @param {string} [options.attachTo]   A token's UUID: the area is centred on it and follows it when it moves.
 * @param {number} [options.radius=5]   In scene units (feet).
 * @param {string} [options.name]       Shown on the map and in chat, such as "Moonbeam".
 * @param {string} [options.color]
 * @param {number} [options.top]        Top of the area, in scene units, such as 40 for Moonbeam.
 * @param {number} [options.bottom]
 * @param {string[]} [options.triggers=["enter"]]  Any of "enter", "turnStart", "turnEnd".
 * @param {string} [options.concentration] UUID of the caster's concentration effect; the area ends with it,
 *   and so do the tokens in endWith.
 * @param {string} options.formula      Damage or healing roll, such as "3d10".
 * For "save-damage":
 * @param {string} [options.ability="con"]  Saving throw ability.
 * @param {number} [options.dc=10]
 * @param {string} [options.damageType="force"]
 * @param {"half"|"none"} [options.onSave="half"]
 * For "heal":
 * @param {number} [options.uses=1]          How many times it can heal before it ends.
 * @param {boolean} [options.alliesOnly=true] Only heal tokens with the caster's disposition.
 * @param {number} [options.disposition]     The caster's token disposition.
 * @param {boolean} [options.skipFull=true]  Don't use up a heal on a creature at full health.
 * @param {string[]} [options.exclude]       Creature types it can't heal; default undead and construct.
 * @param {string[]} [options.endWith]       Token UUIDs to remove when the area ends, such as a summoned spirit.
 * @returns {Promise<string|null>} The area's Region UUID.
 */
async function createArea(options = {}) {
  if (!canvas.scene || !needGM()) return null;
  return tokenMoverSocket.executeAsGM("createAreaAsGM", canvas.scene.id, options);
}

/** Move an area you made so it is centred on a point. */
async function moveArea(regionUuid, center) {
  if (!needGM()) return false;
  return tokenMoverSocket.executeAsGM("moveAreaAsGM", regionUuid, center.x, center.y);
}

/** Remove an area you made, and the tokens in its endWith. */
async function deleteArea(regionUuid) {
  if (!needGM()) return false;
  return tokenMoverSocket.executeAsGM("deleteAreaAsGM", regionUuid);
}

/**
 * Find an area on the current scene by its name and the user who made it,
 * such as the Moonbeam this player cast earlier.
 * @returns {RegionDocument|null}
 */
function findArea(name, userId = game.user.id) {
  return canvas.scene?.regions.find(r => {
    const area = r.getFlag(MODULE_ID, "area");
    return area && area.label === name && area.createdBy === userId;
  }) ?? null;
}

const areaBusy = new Set();

/** Handle an area's Region event. Only the active GM's client acts. */
async function handleAreaEvent(region, event) {
  if (!game.users.activeGM?.isSelf) return;
  const area = region?.getFlag(MODULE_ID, "area");
  const tokenDoc = event?.data?.token;
  const actor = tokenDoc?.actor;
  if (!area || !actor || area.ignore?.includes(tokenDoc.uuid)) return;

  // In combat, once per creature per turn. Turn events say which turn they belong to:
  // a turn-end event arrives after the combat has moved on to the next turn.
  const combat = event.data.combat ?? game.combat;
  const round = event.data.round ?? combat?.round;
  const turnIndex = event.data.turn ?? combat?.turn;
  const turn = combat?.started ? `${combat.id}.${round}.${turnIndex}` : null;
  const key = `${region.uuid}|${tokenDoc.id}|${turn}`;
  if (areaBusy.has(key)) return;
  if (turn && region.getFlag(MODULE_ID, `hits.${tokenDoc.id}`) === turn) return;

  areaBusy.add(key);
  try {
    const done = area.kind === "heal"
      ? await areaHeal(region, area, tokenDoc, actor)
      : await areaSaveDamage(area, tokenDoc, actor);
    if (done && turn && region.parent?.regions.has(region.id)) {
      await region.setFlag(MODULE_ID, `hits.${tokenDoc.id}`, turn);
    }
  } finally {
    if (turn) areaBusy.delete(key);
    else setTimeout(() => areaBusy.delete(key), 500);
  }
}

async function areaSaveDamage(area, tokenDoc, actor) {
  const speaker = ChatMessage.getSpeaker({ token: tokenDoc });
  const abilityLabel = CONFIG.DND5E?.abilities?.[area.ability]?.label ?? area.ability.toUpperCase();
  let success = false;
  if (typeof actor.rollSavingThrow === "function") {
    const rolls = await actor.rollSavingThrow(
      { ability: area.ability, target: area.dc },
      { configure: false },
      { data: { flavor: `${area.label}: ${abilityLabel} save (DC ${area.dc})` } }
    );
    const save = Array.isArray(rolls) ? rolls[0] : rolls;
    if (!save) return false;
    success = save.total >= area.dc;
  }
  const roll = await new Roll(area.formula).evaluate();
  let amount = roll.total;
  if (success) amount = area.onSave === "half" ? Math.floor(amount / 2) : 0;
  const typeLabel = CONFIG.DND5E?.damageTypes?.[area.damageType]?.label ?? area.damageType;
  await roll.toMessage({
    speaker,
    flavor: `${area.label}: ${tokenDoc.name} ${success ? "succeeds" : "fails"} and takes ${amount} ${typeLabel} damage.`
  });
  if (amount > 0) await actor.applyDamage([{ value: amount, type: area.damageType }]);
  return true;
}

async function areaHeal(region, area, tokenDoc, actor) {
  if (area.alliesOnly && area.disposition !== null && tokenDoc.disposition !== area.disposition) return false;
  const type = actor.system?.details?.type?.value;
  if (type && area.exclude?.includes(type)) return false;
  const hp = actor.system?.attributes?.hp;
  if (!hp) return false;
  const max = hp.effectiveMax ?? hp.max;
  if (area.skipFull && hp.value >= max) return false;

  const roll = await new Roll(area.formula).evaluate();
  await roll.toMessage({
    speaker: ChatMessage.getSpeaker({ token: tokenDoc }),
    flavor: `${area.label} heals ${tokenDoc.name} for ${roll.total} hit points.`
  });
  await actor.applyDamage([{ value: roll.total, type: "healing" }]);

  const left = (region.getFlag(MODULE_ID, "area.uses") ?? area.uses) - 1;
  if (left > 0) {
    await region.setFlag(MODULE_ID, "area.uses", left);
    return true;
  }
  ChatMessage.create({ speaker: { alias: area.label }, content: `<p>${area.label} has no heals left and fades away.</p>` });
  await endArea(region);
  return false;
}
