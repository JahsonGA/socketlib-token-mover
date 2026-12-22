# socketlib-token-mover

A small Foundry VTT module that uses [SocketLib](https://github.com/manuelVo/foundryvtt-socketlib) so macros run by players can move, place and remove tokens through the GM.

## Features

- **Move a token as the GM**, so a player's macro can teleport or push a creature they don't own.
- **Place and remove tokens as the GM**, for summons such as Healing Spirit. The player who places a token owns it.
- **Pick a spot on the map**, with an optional range limit, grid snapping and a preview of the token. This replaces Warp Gate's crosshairs, which no longer work on current Foundry versions.
- **Spell areas**, for spells such as Moonbeam and Healing Spirit: a Region that rolls a saving throw and deals damage, or heals, when a creature enters it or starts or ends its turn in it, at most once per turn in combat. An area can follow a token, and it ends with the caster's concentration. This replaces Active Auras for these spells.
- **A compendium of teleport macros**: Teleport Target and Vortex Warp (Item Macro).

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

Macros written for 1.0 still work: `tokenMoverSocket.executeAsGM("moveTokenAsGM", tokenUuid, x, y)` takes the token's top-left corner.

## Versions and releases

Releases are made by the shared workflow in [development-tool-templates](https://github.com/JahsonGA/development-tool-templates); this repo only holds the short callers in `.github/workflows/`.

1. Work on `beta`. Set `version` in `module.json` to `X.Y.ZvW`, where W counts the beta builds. Pushing that publishes a pre-release, `vX.Y.ZvW-beta`, for testing.
2. Open a pull request from `beta` into `main`. The guard only allows PRs from `beta`, with a version that hasn't shipped.
3. Merging publishes the stable release `vX.Y.Z`. Its attached `module.json` and `module.zip` carry the version and links, and the manifest URL above always points at the newest stable release, so Foundry offers the update.

## Requirements
SocketLib must be installed and enabled.

## Compatibility
Foundry VTT v12 to v14. Spell areas need the dnd5e system. Works alongside Sequencer and Midi-QOL, and replaces Warp Gate and Active Auras for the macros that used them.

On Foundry v14 build 368, moving a token onto a square another token is in can throw an error inside Foundry's movement animation. That is a Foundry bug and happens without this module.

## License
This project is licensed under the MIT License.

Created by Jahson Gonzalez-Allie
