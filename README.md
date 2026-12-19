# A-Worlds

**Social VR where every world is a website.**

Imagine a friend sends you a link to a greenhouse. You open it on your phone, walk around, then come back in a headset. Your friend is there. You talk for a while, open your saved sites and place a portal on the grass. They can see where it leads and follow you through. The next site belongs to someone else.

Nobody had to upload either world to the same platform. The two authors never had to agree to link to each other. **You made the connection.**

A-Worlds is a project to make that experience possible with [A-Frame](https://aframe.io/), WebXR and small JavaScript libraries. We call a world a **site** because it has a URL, an independent owner and a life outside any one app.

[Welcome Lounge](https://lounge.a-worlds.org/) · [Town Square](https://square.a-worlds.org/) · [Hub](https://arteeh.com/) · [Greenhouse](https://greenhouse.a-worlds.org/) · [Build a first site](docs/guides/getting-started.md) · [Roadmap](#roadmap)

> **Early development.** Hub and Greenhouse are working experiments with their own scripts. This repository brings the reusable parts together. These libraries are prototypes, not a stable SDK. Personal portals and the optional personal client are available; shared portals are experimental.

## Getting around

|              | Desktop | Headset                               | Phone       |
| ------------ | ------- | ------------------------------------- | ----------- |
| Move         | WASD    | Left stick                            | Joystick    |
| Look or turn | Drag    | Look around, right stick to snap turn | Drag        |
| Jump         | Space   | Right A                               | —           |
| Menu         | M       | Left Y                                | Menu button |
| Push-to-talk | Hold V  | Hold left X                           | —           |

**People → Hear others** starts on. Click or tap the scene if the browser blocks audio. Your microphone starts off. Choose **On** for an open mic, **Push-to-talk** to speak only while holding the control, or **Off** to stop capture.

## Try it in VR

Our primary target is **Chrome on Windows with SteamVR as the active OpenXR runtime**. We’ve entered [Hub](https://arteeh.com/) on a PICO 4 over Steam Link. That gives us a PCVR setup where we can develop both the sites and the Chrome extension.

If entering VR hangs or shows a black screen, try disabling **WebXR Layers** in Chrome and relaunching. See the [tested setup and workaround](docs/browsers.md#steamvr-and-chrome) before changing any flags.

Meta Quest Browser is a candidate for a second target, subject to testing and an extension distribution path. Sites should still work for guests without the extension.

## Bring your settings

- **With Chrome:** [download the preview](https://github.com/arteeh/a-worlds/releases), unzip it, [install the unpacked extension](extension/), choose a public avatar URL and approve each site separately. Use the toolbar to adjust comfort or send one saved site. The site does not get the rest of the list.
- **Without an extension:** enter as a guest. Walk, talk, wear world avatar stands temporarily, adjust per-site settings, and check People or account status via **M** or **left Y**. On default multiplayer sites (`aw-menu` uses `requireExtension: true`), cross-world **Saved sites** and your personal avatar wardrobe stay locked until the A-Worlds Helper extension trusts the site; standalone sites using `aw-menu="requireExtension: false"` keep per-origin browser **Saved sites** open to guests.
- **Just visiting?** Neither is required. Only use avatars you trust. Model sharing is off by default. See [room features](libraries/README.md#optional-multiplayer) for voice, safety and avatar sharing.

## What should belong to whom?

**Visitors choose what travels with them.** Arrive as a guest. Wear a built-in robot or choose your own avatar. Decide which sites can recognize you. Keep your wardrobe, friends, saved sites and comfort settings under your control. A site should be able to receive one approved avatar without getting your entire wardrobe.

**Authors choose what goes into a site.** A quiet gallery might use only movement and a mirror. A workshop might add shared tools and spatial voice. An author can use avatars without networking, replace the menu, or publish a static HTML file without registering anywhere. Picking one library should never mean adopting the rest.

**Communities choose their infrastructure.** Run a room server, use one you trust, or skip multiplayer. Publish a directory of favorite sites without becoming the gatekeeper for visiting them. Optional services such as Nostr relays could carry encrypted invitations; they don't need to carry your movements or know every place you visit.

## A portal is a link you can put somewhere

Save a destination. In **Saved sites → Place portal**, choose who can see it, aim at a clear spot and confirm. The last confirmed option on this site is marked next time:

- **Only me** — stays on your device, even in a crowded room.
- **Anyone here** — shares a temporary portal with the room. Each person chooses whether to enter.
- **Friends** — sends the portal only to verified friends present. If the site can't do that, the option stays unavailable.

A shared portal shows its destination, can be hidden locally and expires. Sharing a portal doesn't share your saved sites. Restricting its audience doesn't make a public destination private, either.

Try the [three-person walkthrough](docs/rooms.md) for voice, avatar sharing, mutual verification and a return trip from Greenhouse without a permanent portal.

## Repository map

| Path                                                                                                                     | What's here                                                                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [libraries/](libraries/)                                                                                                 | One folder per library. Start with [controls](libraries/controls/), [avatar](libraries/avatar/), [menu](libraries/menu/) and [portals](libraries/portals/). |
| [examples/full-world/](examples/full-world/) · [tools/create-site.mjs](tools/create-site.mjs)                            | Full World Starter wiring all 14 libraries locally plus a zero-dependency CLI to scaffold a new site and sync library updates.                              |
| [examples/solo/](examples/solo/) · [tools/preview/](tools/preview/)                                                      | Try the mirror or run the two example sites locally without joining a room. See the [test plan](docs/phase-1.md).                                           |
| [examples/directory/](examples/directory/) · [live reader](https://directory.a-worlds.org/)                              | Browse sites from one or more independent lists. [Publish a manifest](docs/manifest.md).                                                                    |
| [extension/](extension/)                                                                                                 | Optional Chrome client for a wardrobe, movement settings and individual saved sites, identity and friends.                                                  |
| [server/](server/) · [Hosting guide](docs/guides/multiplayer.md)                                                         | Operate signalling and TURN. [Private invitations](docs/invitations.md) are a separate prototype.                                                           |
| [tools/vrchat-to-vrm/](tools/vrchat-to-vrm/) · [live studio](https://converter.a-worlds.org/) · [tools/vrm/](tools/vrm/) | Browser-only VRChat-to-VRM 1.0 studio and CLI inspector to [port an authorized avatar](docs/guides/avatar-vrm.md) and check it before sharing.              |
| [docs/](docs/)                                                                                                           | [Guides](docs/guides/), [browser research](docs/browsers.md) and device test plans.                                                                         |
| [hub](https://github.com/arteeh/hub) · [greenhouse](https://github.com/arteeh/greenhouse)                                | Independent example sites, linked here as Git submodules.                                                                                                   |

The menu belongs **in the site**, so it can work on a standalone headset without an extension. A personal client can make cross-site choices convenient where supported. Neither should be required to open a URL.

## Roadmap

Phases 1–4 have working prototypes. [Private invitations](docs/invitations.md) run separately from the public sites. Phase 5 has [three external checks](https://github.com/arteeh/a-worlds/issues/5) remaining.

| Phase                                                                    | What you should be able to do                                                                                        |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| [1 · Standalone sites](https://github.com/arteeh/a-worlds/issues/1)      | Walk around as Eris, see yourself in a mirror and place a personal portal without a multiplayer server or extension. |
| [2 · Personal client](https://github.com/arteeh/a-worlds/issues/2)       | Bring an avatar and preferences to another site with permission.                                                     |
| [3 · Social presence](https://github.com/arteeh/a-worlds/issues/3)       | Meet, talk and travel together through a shared portal.                                                              |
| [4 · Identity and friends](https://github.com/arteeh/a-worlds/issues/4)  | Recognize a friend elsewhere, invite them privately and place a friends-only portal.                                 |
| [5 · Independent ecosystem](https://github.com/arteeh/a-worlds/issues/5) | Publish a site, host multiplayer and run a directory without asking us for anything.                                 |

**The test of decentralization:** if A-Worlds disappeared tomorrow, your sites should still open, your links should still work and your friends should still be yours.

## Development

Use vanilla JavaScript. No build step is needed to serve the examples. For development, run `bun fmt --check` and `bun lint` at the root on Bun 1.5+. CI rejects formatting drift, lint warnings, inline overrides and code comments. See [AGENTS.md](AGENTS.md) for the repository rules and [room checks](docs/rooms.md) for browser verification.
