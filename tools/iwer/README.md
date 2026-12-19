# Test a site without a headset

This optional Node CLI uses the [Immersive Web Emulator bridge](https://github.com/meta-quest/immersive-web-emulation-runtime/tree/main/packages/extension-bridge) as a library. It doesn't start an MCP server, require an agent configuration or install anything into the site. It can exercise the site's WebXR code, **not** the SteamVR compositor, headset performance or the Chrome Layers workaround.

1. From this directory, run `bun install --frozen-lockfile --ignore-scripts` (Bun 1.5+). No global install.
2. With the [emulator extension](https://chromewebstore.google.com/detail/immersive-web-emulator/cgffilbpcibhmcfbgggfhfolhkfbhmik) installed in Chrome, open a **single** test tab, such as [Hub](https://arteeh.com/). Click its toolbar icon and enable **Emulate WebXR on this site**. Keep the tab active.
3. Run a status check and approve the extension's **Allow** prompt only for your test tab. Each command opens a temporary loopback listener on `127.0.0.1:8723`, waits up to 45 seconds for the extension to connect, sends one request and closes. Don't run two clients or a separate bridge at once.
4. Click **Enter VR** on the page, then check status again. Turn emulation off and reload before testing with a real headset.

```sh
bun iwer.mjs list
bun iwer.mjs xr_get_session_status
bun iwer.mjs xr_get_transform --help
echo '{"device":"headset"}' | bun iwer.mjs xr_get_transform -
bun iwer.mjs browser_screenshot
```

Use a JSON argument or pipe JSON to `-` (recommended in PowerShell). Screenshots go to the current directory; keep the intended tab visible.
**“No Immersive Web Emulator is ready” even with the Hub visible?** Before the first approval, IWE 2.0.0 looks at the active tab of Chrome's **last focused window**. A separate Chrome app window (even a chat app beside the Hub) can take that spot. Click the Hub tab itself, then run the command from a terminal without focusing another Chrome window. If that fails, check the per-site toggle and reload the tab.

On Windows with Chrome and IWE 2.0.0 we verified two separate CLI calls against the Hub: session status and headset pose. The simulated Quest 3 reported an installed runtime and a 1.6 m headset height. `sessionActive: false` is normal before entering VR.

The CLI limits input to 16K characters before validation. Bridge 2.9.2 requests Zod 3, so we override it with Zod 4 to address the [oversized collection advisory](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5). Run `bun audit` after updates. Remove the override and direct Zod dependency once the bridge resolves a patched version on its own.

### Missing VR button on desktop with IWE

On the Hub (A-Frame 1.8.0, Chrome 159, IWE 2.0.0), WebXR reported support for immersive VR but A-Frame's startup check had cached `false`. The console showed a rejected fullscreen request without a user gesture. A-Frame had already set `vr-mode` and hidden the button despite there being no XR session. This is different from the SteamVR Layers hang.

Development workaround for this specific state only: in the test tab's DevTools console, recheck WebXR support, use the scene's headset check override, and restore the stock button. This lasts until reload. Don't ship this override or use it during a real session.

```js
const scene = AFRAME.scenes[0];
const button = document.querySelector('.a-enter-vr.fullscreen.a-hidden');
if (
  button &&
  scene.is('vr-mode') &&
  !scene.xrSession &&
  !scene.checkHeadsetConnected() &&
  !document.fullscreenElement &&
  (await navigator.xr.isSessionSupported('immersive-vr'))
) {
  scene.checkHeadsetConnected = () => true;
  scene.removeState('vr-mode');
  button.classList.remove('fullscreen', 'a-hidden');
}
```

Click **VR**. On the Hub we saw the emulator controls and hands, and verified `sessionActive: true`, `sessionMode: "immersive-vr"` and `visibilityState: "visible"` with the CLI. The scene flag alone is not proof of an XR session.
