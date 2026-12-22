/**
 * SOCKETLIB TOKEN MOVER
 * ---------------------
 * Lets macros run by players do the token changes only a GM may make:
 * move a token they don't own, place a new token, and remove one.
 * Also gives macros a location picker, in place of Warp Gate's crosshairs.
 *
 * Requires: SocketLib, and a GM logged in for the GM-side functions.
 *
 * Use from a macro:
 *   const api = game.modules.get("socketlib-token-mover").api;
 *   const spot = await api.pickLocation({ origin: token.center, range: 30, icon: token.document.texture.src });
 *   if (spot) await api.moveToken(target, spot);
 *   const uuid = await api.spawnToken(actor, spot);
 *   await api.dismissToken(uuid);
 */

const MODULE_ID = "socketlib-token-mover";
const LOG = "[SocketLib Token Mover]";
let tokenMoverSocket;

Hooks.once("socketlib.ready", () => {
  tokenMoverSocket = socketlib.registerModule(MODULE_ID);
  tokenMoverSocket.register("moveTokenAsGM", moveTokenAsGM);
  tokenMoverSocket.register("spawnTokenAsGM", spawnTokenAsGM);
  tokenMoverSocket.register("dismissTokenAsGM", dismissTokenAsGM);

  const mod = game.modules.get(MODULE_ID);
  mod.tokenMoverSocket = tokenMoverSocket; // kept for macros written for 1.0
  mod.api = { pickLocation, moveToken, spawnToken, dismissToken };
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
