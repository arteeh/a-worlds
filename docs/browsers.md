# Browser support: separate three questions

Research snapshot · 12 December 2026. **No headset or PCVR runtime was tested for this note.**

Can the browser enter immersive VR? Can it install *our* extension? Can a visitor follow a link to a different origin without leaving VR? Success at one doesn't establish the other two.

| Target | Evidence | What to assume for now |
| --- | --- | --- |
| Meta Quest Browser | [Meta documents WebXR](https://developers.meta.com/vr/documentation/web/webxr-perf/). [AdGuard describes its release](https://adguard.com/en/blog/adguard-adblocker-vr-meta-quest.html) through a curated extension catalog. | Target WebXR. No verified general Chrome Web Store or unpacked install path for our extension. Investigate catalog eligibility separately. |
| PICO Browser | PICO documents [the built-in browser and WebXR](https://developer.picoxr.com/document/web/) and [Chromium for Android as its base](https://developer.picoxr.com/document/web/web-api/). | Target WebXR. No documented general extension install path found. This is not proof that extensions are technically impossible. |
| PCVR | [A-Frame's browser guide](https://aframe.io/docs/1.8.0/introduction/vr-headsets-and-webxr-browsers.html) is a starting point, not a guarantee for a particular headset and runtime. | Test Windows Chrome and Edge with a configured OpenXR runtime separately. Record Linux results independently. A working desktop extension isn't a WebXR test. |

## Baseline without extensions

Ship the menu, controls, avatar and portal placement as site libraries. Keep saved sites local to the current origin by default. Allow direct entry of a destination. Offer an ordinary link and an explicit Enter VR button when seamless travel isn't available.

For portability, [compare two handoff options](https://github.com/arteeh/a-worlds/issues/14): explicit file import/export and a user-chosen web picker. The latter would let a visitor approve one avatar or destination on a trusted site. Return only that selection to the requesting origin, not an address book or signing key. Test cancellation, pop-up restrictions and loss of immersion before relying on it.

## Real-device checklist

Post results on [issue #6](https://github.com/arteeh/a-worlds/issues/6) with device, OS, browser version, connection method and active runtime. Record **pass / fail / untested** separately for each item.

1. Open a site over HTTPS. Check [isSessionSupported('immersive-vr')](https://developer.mozilla.org/en-US/docs/Web/API/XRSystem/isSessionSupported), then enter VR with a user action.
2. Test head tracking, both controllers, movement, snap turn and menu selection.
3. Follow a link across origins. Note whether immersion continues, needs confirmation or ends. Test Back and a second entry.
4. Separately check the browser's extension catalog and development options. If installation is supported, test a minimal permission-scoped script and storage on two consenting test sites.
5. Repeat travel with no extension and denied permissions. Confirm guest controls and links still work.
