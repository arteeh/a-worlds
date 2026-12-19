# Browser support

Updated 13 December 2026.

## SteamVR and Chrome

**Primary target:** Windows PC running Chrome and SteamVR. Tested path: PICO 4 → Steam Link → SteamVR (OpenXR) → Chrome 159 → [Hub](https://arteeh.com/). Immersive entry passed with WebXR Layers disabled. This doesn’t establish support for all Chromium browsers, cross-site VR continuity or the planned personal client.

1. Connect the headset through Steam Link and start SteamVR.
2. **No VR button?** In the SteamVR status window **on the Windows desktop**, open ☰ → Settings → OpenXR. Check the active runtime. If another runtime (e.g. Virtual Desktop) is selected, note it before switching to SteamVR. The runtime choice affects other OpenXR apps too. Restart Chrome.
3. Open Hub and choose Enter VR. If it works, leave the flags alone.
4. **Black screen, grey floor or “Page isn't responding”?** Paste `chrome://flags/#webxr-projection-layers` into Chrome, set **WebXR Layers** to **Disabled**, relaunch Chrome and retry. On the tested setup, enabling it again reproduced the hang. See also [A-Frame #5864](https://github.com/aframevr/aframe/issues/5864) on a different headset. This is a temporary workaround, not a site requirement. Retry **Default** after browser updates.
5. For comparison, try the [minimal immersive VR sample](https://immersive-web.github.io/webxr-samples/immersive-vr-session.html). Report whether the problem affects both pages.

Turn off WebXR emulation on the site and reload before testing a physical headset.

## Other browsers

Can the browser enter immersive VR? Can it install _our_ extension? Can a visitor follow a link to a different origin without leaving VR? Success at one doesn't establish the other two.

| Target                                      | Evidence                                                                                                                                                                                                                      | What to assume for now                                                                                                                                                   |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Meta Quest Browser (possible second target) | [Meta documents WebXR](https://developers.meta.com/vr/documentation/web/webxr-perf/). [AdGuard describes its release](https://adguard.com/en/blog/adguard-adblocker-vr-meta-quest.html) through a curated extension catalog.  | Target WebXR. No verified general Chrome Web Store or unpacked install path for our extension. Investigate submission and approval before promising the personal client. |
| PICO Browser                                | Standalone VR entry worked on PICO 4. PICO documents [the built-in browser and WebXR](https://developer.picoxr.com/document/web/) and [Chromium for Android as its base](https://developer.picoxr.com/document/web/web-api/). | Target WebXR. No documented general extension install path found. This is not proof that extensions are technically impossible.                                          |
| Other PCVR configurations                   | [A-Frame's browser guide](https://aframe.io/docs/1.8.0/introduction/vr-headsets-and-webxr-browsers.html) is a starting point, not a guarantee for a particular headset and runtime.                                           | Test Edge and other Chromium browsers separately. Record Linux results independently. A working desktop extension isn't a WebXR test.                                    |

## Baseline without extensions

Ship the menu, controls, avatar and portal placement as site libraries. Keep saved sites local to the current origin by default. Allow direct entry of a destination. Offer an ordinary link and an explicit Enter VR button when seamless travel isn't available.

## Real-device checklist

Post results on [issue #6](https://github.com/arteeh/a-worlds/issues/6) with device, OS, browser version, connection method and active runtime. Record **pass / fail / untested** separately for each item.

1. Open a site over HTTPS. Check [isSessionSupported('immersive-vr')](https://developer.mozilla.org/en-US/docs/Web/API/XRSystem/isSessionSupported), then enter VR with a user action.
2. Test head tracking, both controllers, movement, snap turn and menu selection.
3. Follow a link across origins. Note whether immersion continues, needs confirmation or ends. Test Back and a second entry.
4. Separately check the browser's extension catalog and development options. If installation is supported, test a minimal permission-scoped script and storage on two consenting test sites.
5. Repeat travel with no extension and denied permissions. Confirm guest controls and links still work.
