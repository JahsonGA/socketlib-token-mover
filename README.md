# socketlib-token-mover

A small Foundry VTT module that uses [SocketLib](https://github.com/manuelVo/foundryvtt-socketlib) so macros run by players can move, place and remove tokens through the GM.

## Features

- **Move a token as the GM**, so a player's macro can teleport or push a creature they don't own.
- **Place and remove tokens as the GM**, for summons such as Healing Spirit. The player who places a token owns it.
- **Pick a spot on the map**, with an optional range limit, grid snapping and a preview of the token. This replaces Warp Gate's crosshairs, which no longer work on current Foundry versions.
- **Spell areas**, for spells such as Moonbeam and Healing Spirit: a Region that rolls a saving throw and deals damage, or heals, when a creature enters it or starts or ends its turn in it, at most once per turn in combat. An area can follow a token, and it ends with the caster's concentration. This replaces Active Auras for these spells.
- **Marks**, for spells such as Booming Blade: an effect that deals damage if the creature moves 5 feet or more of its own accord, and ends at the start of the caster's next turn.
- **Conditions on other creatures**, for features such as Grapple and Prophecy of Doom: a player's macro can put a status condition or a limited set of effect changes on a creature they don't own. The creature can repeat a save at the end of each of its turns to end it, and can take damage each turn.
- **A compendium of teleport macros**: Teleport Target and Vortex Warp. Neither needs Midi-QOL.

Requires SocketLib. A GM must be logged in for the GM-side functions. Works on Foundry v12 to v14 (tested on v14 with dnd5e 6).

## Installation

1. In Foundry VTT, go to **Add-on Modules** > **Install Module**.
2. Paste this Manifest URL:
https://github.com/JahsonGA/socketlib-token-mover/releases/latest/download/module.json

3. Click **Install** and enable the module and SocketLib in your world.

## Using it in a macro

```js
const mover = game.modules.get("socketlib-token-mover").api;

// Let the user click a spot within 30 ft of their token (right-click or Escape cancels)
const spot = await mover.pickLocation({ origin: token.center, range: 30, icon: token.document.texture.src });
if (!spot) return;

// Move any token so it is centred on that spot, even one the player doesn't own
await mover.moveToken(target, spot);

// Place a token for a world actor, then remove it later
const uuid = await mover.spawnToken(game.actors.getName("Healing Spirit"), spot);
await mover.dismissToken(uuid);

// A 10-foot-wide beam: creatures save or take 2d10 radiant damage
const area = await mover.createArea({
  kind: "save-damage", name: "Moonbeam", center: spot, radius: 5,
  triggers: ["enter", "turnEnd"], ability: "con", dc: 14, formula: "2d10", damageType: "radiant"
});
await mover.moveArea(area, newSpot);
await mover.deleteArea(area);
```

| Function | What it does |
|---|---|
| `pickLocation({ origin, range, size, icon, label, snap })` | Waits for a click and returns the centre of the chosen spot, or `null` if cancelled. `range` is in scene units (feet on most D&D maps). |
| `moveToken(token, { x, y })` | Centres a token on the point. Uses the GM's client when the user doesn't own the token. |
| `spawnToken(actor, { x, y }, tokenData)` | Places a token for a world actor, centred on the point, and returns its UUID. |
| `dismissToken(tokenOrUuid)` | Removes a token. |
| `createArea(options)` | Makes a spell area on the current scene and returns its Region's UUID. See below. |
| `moveArea(uuid, { x, y })` | Centres an area you made on a new point. |
| `deleteArea(uuid)` | Removes an area you made, and the tokens in its `endWith`. |
| `findArea(name)` | Finds an area you made on the current scene by its name. |
| `markToken(target, options)` | Marks a creature so it takes damage if it moves of its own accord. See below. |
| `applyEffect(target, options)` | Puts a condition on a creature through the GM's client, and returns the effect's UUID. See below. |

### Spell areas

`createArea` takes:

- `kind`: `"save-damage"` or `"heal"`.
- `center` (`{ x, y }`), or `attachTo`, a token's UUID for an area that follows the token.
- `radius` in feet (default 5), `name`, `color`, and `top` and `bottom` heights in feet.
- `triggers`: any of `"enter"` (a creature enters, or the area appears or moves onto it), `"turnStart"` and `"turnEnd"`.
- `formula`: the damage or healing roll, such as `"3d10"`.
- `concentration`: the UUID of the caster's concentration effect. The area, and the tokens in `endWith`, end with it.
- `endWith`: UUIDs of tokens you own to remove when the area ends, such as a summoned spirit.
- For `"save-damage"`: `ability` (default `"con"`), `dc`, `damageType`, and `onSave` (`"half"` or `"none"`).
- For `"heal"`: `uses` (how many heals before it ends), `alliesOnly` and `disposition` (heal only tokens with the caster's disposition), `skipFull` (default true) and `exclude` (creature types it can't heal; default undead and construct).

The GM's client builds each area and handles its events with the module's own code. A player's macro only sends these settings, so no script a player writes runs as the GM. A player can move or remove only the areas they made.

Saving throws use dnd5e's `rollSavingThrow`, and damage and healing go through `applyDamage`, so resistances and maximum hit points apply. Spell areas need dnd5e.

### Marks

`markToken` takes `name`, `formula` (such as `"1d8"`), `damageType` (default `"thunder"`), `img`, `minDistance` in feet (default 5), `caster` (the caster's token; the mark ends at the start of their next turn), `concentration` (a concentration effect's UUID to end it with) and `effectName` (a Sequencer effect to end with the mark).

When the marked creature moves at least `minDistance`, the GM's client rolls the damage, applies it and removes the mark. A forced move, made with Foundry's "displace" action (as `moveToken` does), doesn't count.

### Conditions

`applyEffect` takes:

- `name`, `img` and `description` (plain text shown on the effect).
- `statuses`: dnd5e status conditions, such as `["grappled"]`. The module adds one of its own, `noReactions` (No Reactions), because dnd5e has none for a creature that can't take reactions. It marks the token; Foundry doesn't stop the reaction itself.
- `changes`: effect changes as `{ key, type, value }`. To keep this from becoming a way to edit any actor, only these keys are allowed: the dnd5e rule keys `attack`, `check`, `save`, `damage` and `d20` (types `dnd5e.advantage` and `dnd5e.bonus`; `{ key: "attack", type: "dnd5e.advantage", value: "-1" }` gives disadvantage on attack rolls), ability check and save roll modes, skill roll modes, movement speeds, and weapon and spell attack and damage bonuses. Other changes are dropped.
- `rounds`: how long it lasts (default 10; 0 for no limit).
- `caster`: the token that caused it. A new effect of the same name from the same caster replaces the old one.
- `concentration`: a concentration effect's UUID to end it with.
- `saveEnds`: `{ ability, dc, when }`. The creature repeats the save at the end (`"turnEnd"`, the default) or start (`"turnStart"`) of each of its turns, and the effect ends on a success.
- `ongoing`: `{ formula, damageType, when }`. The creature takes the damage at the start (default) or end of each of its turns.

Saves, damage and the end of the effect are all handled by the GM's client in combat.

Macros written for 1.0 still work: `tokenMoverSocket.executeAsGM("moveTokenAsGM", tokenUuid, x, y)` takes the token's top-left corner.

## Versions and releases

The release logic lives in my private dev-tools repo. The workflows in `.github/workflows/` fetch it while they run.

1. Work on `beta`. Set `version` in `module.json` to `X.Y.ZvW`, where W counts the beta builds. Pushing that publishes a pre-release, `vX.Y.ZvW-beta`, for testing.
2. When the beta is good, set `version` on `beta` to the full version, `X.Y.Z`. That releases nothing yet.
3. Open a pull request from `beta` into `main`. The guard only allows PRs from `beta`, with a full version that hasn't shipped.
4. Merging publishes the stable release `vX.Y.Z`. Its attached `module.json` and `module.zip` carry the version and links, and the manifest URL above always points at the newest stable release, so Foundry offers the update.
5. Start the next version on `beta`, such as `X.Y.(Z+1)v1`.

## Requirements
SocketLib must be installed and enabled.

## Compatibility
Foundry VTT v12 to v14. Spell areas, marks and conditions need the dnd5e system. Works alongside Sequencer and Midi-QOL, and replaces Warp Gate and Active Auras for the macros that used them.

On Foundry v14 build 368, moving a token onto a square another token is in can throw an error inside Foundry's movement animation. That is a Foundry bug and happens without this module.

## License
This project is licensed under the MIT License.

Created by Jahson Gonzalez-Allie
