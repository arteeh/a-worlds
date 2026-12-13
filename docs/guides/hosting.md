# Build and host a site

1. Start with the [night garden](getting-started.md). Keep your HTML and public assets in one folder. Never put credentials or private source assets in it.
2. To add a model, save a small self-contained file as `models/garden.glb` and add `<a-gltf-model src="./models/garden.glb" position="0 0 -4"></a-gltf-model>` inside the scene. Check its scale and keep the starting view clear.
3. Publish the folder on any static host that serves HTTPS. Ensure the site URL opens `index.html` and serves the model itself rather than an HTML error page. Relative paths also work under a project subdirectory.
4. Open the public URL in a fresh browser, then on the headset. Check the scene loads before entering VR. If immersive entry is unavailable, check [browser support](../browsers.md). A headset's localhost isn't your development computer.
5. Send the URL to someone else. They'll see the same scene, but not you: [shared presence](https://github.com/arteeh/a-worlds/issues/15) is a separate choice.

For an independently hosted copy, also serve the pinned A-Frame script from your site and update the script URL. Keep its license notice.

### Publishing checklist

Upload **only** the public folder. For example, on a host serving a project at `https://example.org/my-garden/`, upload `index.html` at the project root and preserve subfolders like `models/`. No Node server or URL rewrite is needed. A custom domain is optional. Have the host redirect HTTP to HTTPS.

- Visit the project URL (with the trailing slash) in a private window. In the network panel check that scripts are JavaScript, not a host's HTML fallback. Host assets locally or configure CORS on the asset host.
- Serve the scene as a top-level page first. A preview embedded in an editor can have different XR permissions. Verify the sculpture, movement and entry/exit in a headset.
- Share the URL with a second browser. A solo scene doesn't need cookies or an extension. When updating a vendored script, change its URL too, e.g. `menu.js?v=2`, so a cached copy can't mask the update.
