# socketlib-token-mover

A lightweight Foundry VTT module that leverages [SocketLib](https://github.com/manuelVo/foundryvtt-socketlib) to allow **GM-authorized token movement** from macros—even when triggered by players without permissions.

## Features

- **Move any token as the GM**, regardless of player permissions.
- **Exposes a simple API**: `moveTokenAsGM(tokenId, x, y)`
- Tested with animation workflows like *Vortex Warp*, *Misty Step*, and others.
- Seamless integration with custom macros and automation tools.

## Installation

1. In Foundry VTT, go to **Add-on Modules** > **Install Module**.
2. Paste this Manifest URL:
https://github.com/JahsonGA/socketlib-token-mover/releases/latest/download/module.json

3. Click **Install** and enable the module for your world.

## How It Works

This module registers a single GM-executable function using SocketLib:

```
SocketLib.register("socketlib-token-mover", "moveTokenAsGM", (tokenId, x, y) => {
const token = canvas.tokens.get(tokenId);
if (!token) return ui.notifications.error("Token not found.");
return token.document.update({ x, y });
});
```

Once active, any macro can call this function using:
```
await SocketLib.executeAsGM("socketlib-token-mover", "moveTokenAsGM", tokenId, x, y);
```
This bypasses the permission check and moves the token as if a GM had done it.

## Versions and releases

Releases are made by the shared workflow in [development-tool-templates](https://github.com/JahsonGA/development-tool-templates); this repo only holds the short callers in `.github/workflows/`.

1. Work on `beta`. Set `version` in `module.json` to `X.Y.ZvW`, where W counts the beta builds. Pushing that publishes a pre-release, `vX.Y.ZvW-beta`, for testing.
2. Open a pull request from `beta` into `main`. The guard only allows PRs from `beta`, with a version that hasn't shipped.
3. Merging publishes the stable release `vX.Y.Z`. Its attached `module.json` and `module.zip` carry the version and links, and the manifest URL above always points at the newest stable release, so Foundry offers the update.

## Requirements
SocketLib must be installed and enabled.

## Compatibility
Designed for Foundry VTT v10+

Works well with Midi-QOL, Warpgate, and Sequencer

## License
This project is licensed under the MIT License.

Created by Jahson Gonzalez-Allie
