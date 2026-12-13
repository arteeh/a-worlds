# Meet, talk and travel together

Use separate browser profiles or devices. Grant microphone permission only if you intend to speak. Someone in the same room can see your head and controller movements; a peer connection can expose network addresses. No extension is needed to join.

## Two visitors and a late arrival

1. Open [Hub](https://arteeh.com/) in A and B. Walk apart and face each other. You start as robots. If you enter VR, look around and raise one hand; check the pose from the other browser. A third person in [Greenhouse](https://greenhouse.arteeh.com/) should see neither of you.
2. Open **M** or **left Y**. Under **People**, enable listening on A. Enable B's microphone, then hold **V** or **left X** to talk. Release to silence the track; turn the mic **off** to stop capture. Walk closer and farther. Test mute, personal space, avatar filtering and block. These controls are local, not bans. A new connection can have a new peer ID.
3. On B select a trusted, shareable humanoid GLB using **Personal**. Under **Avatars**, offer a public URL. A can decline without contacting the file host or accept and check the rendered model. A public offer tells peers the URL; loading it contacts that host. Never put tokens or private links in it.
4. Stop sharing, then try the stripped nearby copy. Only a consenting peer should load it. Stopping or leaving removes the displayed copy, **not** any copy the recipient saved. Stripping common metadata isn't anonymization. A budget or validation failure should leave a robot.
5. On A save Greenhouse, place a private portal and confirm B cannot see it. Under **Portals** enable **Anyone here** for just the next placement. Place another doorway on clear ground. B and a newly joined third visitor should see only the shared one. Try hiding it and blocking its owner. No navigation should occur without the visitor choosing to travel.
6. Have B and the third visitor follow the shared link first. A must stay until both have left: the portal disappears when its owner leaves. Verify the destination origin at confirmation. Join them in Greenhouse. There is no permanent portal back.

## What was exercised

Bedrock Chromium, isolated HTTPS site fixtures, a local EasyRTC container and local TURN: three participants plus a separate room, interpolated pose, disconnect cleanup, signaling reconnect with a new peer ID, nominated relay-to-relay ICE pair, and real WebRTC voice tracks from a synthetic microphone. Switching off stopped capture. Eris v6 rendered on another client after both URL consent and a 222-chunk nearby transfer. The late visitor saw the shared portal, not the private one. See the [library map](../libraries/) for integration details.

Still check on physical devices: spatial sound quality, microphone echo and push-to-talk ergonomics, controller accuracy and immersive re-entry after cross-site travel. A local forced relay isn't a test across two independent networks.
