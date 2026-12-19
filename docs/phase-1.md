# Phase 1 · Solo test plan

A successful run does **not** need a room, an account, a browser extension or someone else online. Opening a public site normally is a separate test: it may run its own visitor scripts.

Use a fresh browser profile with extensions off. Record the browser, runtime, device, build commit and any flags. Record **pass**, **fail** or **not tested** per row. Repeat in emulated XR if available, but report that separately from a headset.

## Start small

1. Open the [mirror example](../examples/solo/). Try the floating robot head first, then a local avatar. Keep the network log across navigations: static assets are expected; requests to presence, relay, identity or telemetry services are not.
2. Run the [two site previews](../tools/preview/) with the same libraries. Check that the existing sites haven't been modified.
3. For real travel use two HTTPS origins that you control. A loopback HTTP server is useful for developing WebXR, but an HTTP URL is **not** an acceptable saved portal destination. Don't weaken the URL rules for testing.

## Integration gates

| Task                                                    | What to exercise                                                                                                    | What counts as a pass                                                                                                                                          |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Movement](https://github.com/arteeh/a-worlds/issues/7) | Walk to the edge of Hub and across Greenhouse. Hold a movement key, open the menu, release the key and close it.    | Spawn and bounds come from each site. No drift during or after menu input. Touch cancellation and tab switching don't leave movement stuck.                    |
| [Avatar](https://github.com/arteeh/a-worlds/issues/8)   | Load Eris v6, a permitted VRM fixture, then an invalid asset. Turn, look down, raise each hand and step sideways.   | Upright at floor level; no face blocking the view. Reflection follows the correct hand. An invalid file falls back to the robot rather than breaking movement. |
| [Menu](https://github.com/arteeh/a-worlds/issues/9)     | Save, check the site name, reload, forget. Deny storage. Test another origin.                                       | Private to the current origin; memory-only use still works. No multiplayer controls. Placing sends just the selected destination.                              |
| [Portals](https://github.com/arteeh/a-worlds/issues/10) | Try a spawn point, a person, the edge and clear ground. Rotate, cancel, confirm, dismiss and let one expire.        | Invalid previews cannot be confirmed. The real origin is legible, regardless of saved title. No arrival or placement triggers a trip.                          |
| [Travel](https://github.com/arteeh/a-worlds/issues/10)  | Create a temporary link from Greenhouse to Hub. Enter deliberately. Try Back, blocked navigation and a second trip. | No permanent return portal. No redirect loop or stuck overlay. An ordinary link still works. Record whether immersion continues or requires re-entry.          |

## Physical headset pass

Use [the browser checklist](browsers.md#real-device-checklist). Test both rays, the menu button, locomotion and snap turn with the headset offset from the rig origin. Confirm that turning doesn't translate the headset. Check readability, comfort and frame pacing in front of the mirror. Emulation can expose broken input routing but can't establish these comfort properties.

File reproducible failures on the linked task with the smallest example that shows the problem. Keep private destinations and browser profile data out of screenshots and logs.

## First integration run · 13 December 2026

On Bedrock, Chromium via Playwright (software rendering), with IWER emulating a Quest 3 for the immersive steps:

- Walked with W; opening the menu stopped keyboard movement. Entered immersive VR, moved by stick, snapped 30° and toggled the menu with Y.
- Loaded a local Eris v6 GLB with both hands tracked, then a VRM 1.0 fixture on desktop. An invalid asset switched to the robot. No avatar files ship in this repo.
- Served local preview files through Playwright routes for two separate HTTPS test origins. Saved Hub in Greenhouse, renamed it, reloaded, placed and rotated a personal portal via the component APIs, and cancelled navigation via the site event. Followed the ordinary fallback link to Hub. Its saved list was empty. Back restored Greenhouse with its own list; forgetting the entry worked. No presence, identity or telemetry requests observed.

Still to verify on physical hardware: controller targeting and wrist angles, mirror stereo and performance, touch input, walking through a portal on uneven ground, and VR re-entry after cross-site navigation. This is not a report on the deployed sites.

## Follow-up · 13 December 2026

Using production site files on two isolated HTTPS test origins with presence disabled, entered immersive VR in Greenhouse, rotated and confirmed an Only me portal to Hub, entered VR there, used Back, then entered VR in Greenhouse again. The saved target remained and the navigation lock cleared. These were explicit re-entries, not a continuous WebXR session.

The fitting room also loaded a private VRM 1.0 probe of Eris v6: 52 bones, 1.60 m calibrated eye height, both emulated controllers tracking and reflected, no face in the camera. Requests went to the fixture and A-Frame hosts only. Separate two-client tests rendered that VRM via both consented transfer methods. Touch emulation on both sites exercised the joystick and a menu tap. These checks do not replace the physical headset pass above.

## Refinement checks

- Look straight down on each site: a new guest sees the floor, another visitor sees a floating visor. An invalid model falls back to the same head. With a humanoid loaded, compare hips, chest and feet at the horizon and straight down with idle animation disabled.
- Open the fitting room and back away to the edge of the deck. Check the reflection at an angle and at arm’s length, then repeat in both eyes.
- Try Space and right A while standing, walking, airborne, and with the menu open. A jump should land at the current floor height, even if a menu opens mid-jump. A second client should see the jump. Grips rotate portal previews without conflicting with jump or push-to-talk.
