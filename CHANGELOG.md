# Changelog

Historical list of changes in releases

## [Unreleased]
* Restore frame event listeners, UI callbacks, tile actions and custom tiles when the room reloads inside your page or `load()` is called again. Anything you removed stays removed. Data sent with `sendMessageToCustomTile` is not sent again, so send it again when the tile's page has loaded.
* `addUICallback` and `addFrameEventListener` now work like the browser's `addEventListener`: the same function added again for the same event is stored and called once, and one remove call removes it. This has two side effects:
  * a function added twice on purpose is now called once;
  * if two parts of your code add the same function and one removes it, it stops for both.
* Fix the remaining listener not being called when one of two listeners is removed before the room connects.
* Fix a new listener not being called after a different function was removed for the same event before the room connected.
* Fix `removeTileAction` leaving the old listener behind, so a tile action added again was called more than once per click.
* `removeTileAction` no longer throws when there is no tile action with that name.

**Check your integration:**
* Register once, outside `frameLoaded`, `connected` and `roomJoined`. These events can fire more than once: all of them after a reload, and `roomJoined` also after each breakout room move.
* Custom tiles are the exception: `addCustomTile` still does nothing before `connected`, so add them there or later. Adding a tile again after a reload does not create a second one if its `name` stays the same. With the same `html`, the tile's page does not load again either: if that page tells yours when it is ready, listen for that message all the time, not only after you call `addCustomTile`.
* If you have to register inside one of them, use the same function every time. A new inline function is a different listener, so it adds one more call each time. If you need a new function, keep a reference to the old one and remove it before you add the new one.
* Pass the same function to `removeUICallback` and `removeFrameEventListener` that you added. After the room connects, removing a different function does nothing, and the listener you added now also stays active after a reload.
* A `leaveSession` callback now also stays active after a reload. The room does not leave by itself while the callback is registered, so the callback has to handle leaving every time.
* Tile actions and custom tiles stay after the user joins again with another role, or after `load()` opens another room. Remove them yourself if they should no longer be shown.
* If you counted on a reload to clear custom tiles, call `removeCustomTile`.
* Use the same `name` every time you add the same custom tile. With a new name each time, for example one with a timestamp, the old tile now stays next to the new one.

## [v0.0.60] - 2026-12-14
* Fix commands and registrations dropped when sent from early `connected` listeners ([#e620c2e4](https://github.com/digitalsamba/embedded-sdk/commit/e620c2e42fa172d3e77af1e680a4562d0db52037)).
* Send listeners, UI callbacks and tile actions registered while the room is connecting ([#ce1848d0](https://github.com/digitalsamba/embedded-sdk/commit/ce1848d07b3f08ef728de830a1dbe1ad0bf19423)).
* Fix `removeFrameEventListener` disconnecting the event while other listeners remain ([#e31c2bd3](https://github.com/digitalsamba/embedded-sdk/commit/e31c2bd36ed3a748935a6a85462b7e9b175de078)).

## [v0.0.59] - 2026-12-02
* Add the transcriptionFailed event ([#8ca85f1a](https://github.com/digitalsamba/embedded-sdk/commit/8ca85f1ae02fe940bf91a69aaca0014b88084fe4)).

## [v0.0.58] - 2026-10-05
* Add addRecordingBookmark method ([#81c0b5c2](https://github.com/digitalsamba/embedded-sdk/commit/81c0b5c21947803e2d60b7285cacd7652a2f0d42)).

## [v0.0.57] - 2026-07-20
* Migrate to OIDC tokens ([#0ff8ba36](https://github.com/digitalsamba/embedded-sdk/commit/0ff8ba368a82697b08b5ba44bcb9e98233609423)).

## [v0.0.56] - 2026-07-14
* Add waiting room entry events ([#c86657ff](https://github.com/digitalsamba/embedded-sdk/commit/c86657ff34274edafd22ef4826b47b7bd140e7bc)).
* New media connection failed event ([#712c14c6](https://github.com/digitalsamba/embedded-sdk/commit/712c14c67bad9d1ee2c25f8a56773d137066c273)).

## [v0.0.55] - 2026-04-20
* Add joinScreenEnabled to InitialRoomSettings to override room default ([#8d09915a](https://github.com/digitalsamba/embedded-sdk/commit/8d09915a4bea05ad69bb4cf8bd64985cd957721d)).

## [v0.0.54] - 2026-02-09
* Add proper typing for iframe class attributes ([#8d06a79e](https://github.com/digitalsamba/embedded-sdk/commit/8d06a79e3cb4861b8769594ffd76208028187c50)).
* Support optional "publicRoomUrl" for invite overrides ([#5f9c7fb5](https://github.com/digitalsamba/embedded-sdk/commit/5f9c7fb52da37aea473876162298d13f9f7afe38)).
* Add new applySpokenLanguageToAll param to captions options ([#21f2bd54](https://github.com/digitalsamba/embedded-sdk/commit/21f2bd54e26c5541d23d89253b04d9f27bfc1c0b)).

## [v0.0.53] - 2026-01-12
* Add restreaming events ([#6c839585](https://github.com/digitalsamba/embedded-sdk/commit/6c839585476ab8e2bb2348d3386400bd674f9b2d)).

## [v0.0.52] - 2025-09-29
* Add `audioOnly` property to RoomState interface ([#5c5731a7](https://github.com/digitalsamba/embedded-sdk/commit/5c5731a7047b7991c801ab0e309fcad95aa0d125)).
* Add new methods for managing mobile app screenshare ([#0842fb09](https://github.com/digitalsamba/embedded-sdk/commit/abc94b67d0151d6dbd704b8e90054c0933a8400e)).

## [v0.0.51] - 2025-08-18
* Batch multiple enumeration calls into a shared promise ([#2b666c9e](https://github.com/digitalsamba/embedded-sdk/commit/63a1e03d4e3da93d2051bc4ad6bae39546400184)).

## [v0.0.50] - 2025-08-18
* Add new methods for managing topbar ([#77c4ffbc](https://github.com/digitalsamba/embedded-sdk/commit/77c4ffbcf6e734d09e670707067ff859f7022caa)).

## [v0.0.49] - 2025-08-04
* Improved device enumeration to avoid using getUserMedia when not required ([#7238a01f](https://github.com/digitalsamba/embedded-sdk/commit/7238a01fa8a802a5132db4c818f0e735efdd4e32)).

## [v0.0.48] - 2025-06-09
* Add new method to send post message events to custom tiles ([#b07141c](https://github.com/digitalsamba/embedded-sdk/commit/b07141c2ae98424dec823d9e487b8caedd8ef0b3)).

## [v0.0.47] - 2025-05-12
* Add support for multiple virtual backgrounds via initial config ([#05395a7a](https://github.com/digitalsamba/embedded-sdk/commit/05395a7aa07bfb38697464b55897268d7636cb45)).

## [v0.0.46] - 2025-04-30
* Update allowBroadcast types to reflect new API ([#71949475](https://github.com/digitalsamba/embedded-sdk/commit/7194947501c83ed40b727f6fd85d4df8fc59881f)).

## [v0.0.45] - 2025-04-14
* Add video virtual backgrounds support ([#bee6e78e](https://github.com/digitalsamba/embedded-sdk/commit/bee6e78e303b8219a5a26c36bbb45e8549e452cc)).
* Add new methods for managing custom tiles ([#6f0fa570](https://github.com/digitalsamba/embedded-sdk/commit/6f0fa57028d332d6fd21c5257980e93355ebcb9c)).

## [v0.0.44] - 2025-01-23
* Add new `createWhiteboard` method, and update exist whiteboard methods ([#48058f61](https://github.com/digitalsamba/embedded-sdk/commit/48058f61a85a5f8095a4d8bf7eabd1b4be57ad02)).
* Add new methods for managing library files ([#870ce040](https://github.com/digitalsamba/embedded-sdk/commit/870ce040e618131106595fd242f2f6b8db4b9cd8)).

## [v0.0.43] - 2025-01-09
* Add a `templateParams` param to init options ([#c8c5c43e](https://github.com/digitalsamba/embedded-sdk/commit/8f3fb6c678cd285afdf031990d9bdfb8ad3790fe)).

## [v0.0.42] - 2024-12-27
* Don't try to request user media to enumerate media devices if no devices were preconfigured ([#cce3487](https://github.com/digitalsamba/embedded-sdk/commit/cce34876ad17935c76d0d94f3472ff822a43bd72)).
* Add a list of new methods for whiteboard management `openWhiteboard`, `closeWhiteboard`, `toggleWhiteboard` [#cd611f3](https://github.com/digitalsamba/embedded-sdk/commit/cd611f377a64ccaa47273b72bde82c05a3f39212)
* Add `addImageToWhiteboard` method (#4694a47)[https://github.com/digitalsamba/embedded-sdk/commit/4694a478b960465af58f6c29f1ae1000afe8765c]
* Add `speakerStoppedTalking` event to type definitions (#d0510bb)[https://github.com/digitalsamba/embedded-sdk/commit/d0510bbcad6d4cfb74a2d089af279ae84f866637]

## [v0.0.41] - 2024-09-17
* Support `userLeftBatch` event from frontend, emit individual `userLeft` events for users in the payload. ([#6474ee5](https://github.com/digitalsamba/embedded-sdk/commit/6474ee5a38b1d557ade2ed6fcc9411eab0287f83)).

## [v0.0.40] - 2024-07-12
* Add a `requireRemoveUserConfirmation` param to initial settings ([#564e3ac](https://github.com/digitalsamba/embedded-sdk/commit/564e3acc718ed2f3a172d96b07b538fda2ed8fb3)).

## [v0.0.37] - 2024-06-13
* Add support for custom 'tileActions' ([#64](https://github.com/digitalsamba/embedded-sdk/pull/64)).
* Add `chatMessageReceived`  event to type definitions ([#ed7cd15](https://github.com/digitalsamba/embedded-sdk/commit/ed7cd15c8e5fdde32935c814e2573f6a4d72ce9d))
* Add `requireConfirmation` prop to `endSession` command (true by default) ([#e5476c6](https://github.com/digitalsamba/embedded-sdk/commit/e5476c6af06a05d0f4ff8c404e1270073cf65f91))

## [v0.0.35] - 2023-11-16
* Add `sessionEnded`  event to type definitions ([#146f159](https://github.com/digitalsamba/embedded-sdk/commit/146f1599e74590aa0a3f130bf38cee1071120874))

## [v0.0.34] - 2023-11-01
* Add `UICallback` commands to attach listeners for custom interface actions in embedded app ([#59](https://github.com/digitalsamba/embedded-sdk/pull/59))
* Add `changeRole` command and `roleChanged` event ([#60](https://github.com/digitalsamba/embedded-sdk/pull/60))


## [v0.0.33] - 2023-10-05
* Add `appLanguage` field to room state to match rooms localization language
* Add virtual background image `name` field to room state
* Expose list of active media devices in room state

## [v0.0.31] - 2023-09-07
* Allow listening to document or window events fired inside the frame ([#47](https://github.com/digitalsamba/embedded-sdk/pull/47))
* Allow pre-selecting app language using init options ([#48](https://github.com/digitalsamba/embedded-sdk/pull/48))

## [v0.0.29] - 2023-09-01
* Fix an issue with EventEmitter import in typescript declaration

## [v0.0.28] - 2023-08-24
* Connect demos to test drive endpoint to dynamically create demo rooms
* Allow pre-selecting media devices through initial settings ([#44](https://github.com/digitalsamba/embedded-sdk/pull/44))
* Add support for custom CNAME, handle cname property in init options ([#45](https://github.com/digitalsamba/embedded-sdk/pull/45))

## [v0.0.27] - 2023-08-09
* Fix an issue with stored state not resetting properly when creating a new control instance

## [v0.0.26] - 2023-08-09
* Add missing type definitions for newest methods and state fields ([#01a3bf1](https://github.com/digitalsamba/embedded-sdk/commit/01a3bf1730b03db453acf091e39e4c2c6ea61e22))
