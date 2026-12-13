# Meet, talk and travel together

Use separate browser profiles or devices. Grant microphone permission only if you intend to speak. Someone in the same room can see your head and controller movements; a peer connection can expose network addresses. No extension is needed to join.

## Two visitors and a late arrival

1. Open [Hub](https://arteeh.com/) in A and B. Walk apart and face each other. You start as floating robot heads. If you enter VR, look around and raise one hand; check the pose from the other browser. A third person in [Greenhouse](https://greenhouse.arteeh.com/) should see neither of you.
2. Open **M** or **left Y**. Under **People**, check that **Hear others** is on by default and **Microphone** is off. On B choose **Microphone → Push-to-talk**, then hold **V** or **left X** to talk. Release to silence the track; turn the mic **off** to stop capture. Walk closer and farther. Test mute, personal space, avatar filtering and block. These controls are local, not bans. A new connection can have a new peer ID.
3. On B select a trusted, shareable humanoid GLB using **Personal**. Under **Avatars**, offer a public URL. A can decline without contacting the file host or accept and check the rendered model. A public offer tells peers the URL; loading it contacts that host. Never put tokens or private links in it.
4. Stop sharing, then try the stripped nearby copy. Only a consenting peer should load it. Stopping or leaving removes the displayed copy, **not** any copy the recipient saved. Stripping common metadata isn't anonymization. A budget or validation failure should leave a robot.
5. On A save Greenhouse, place a private portal and confirm B cannot see it. Choose **Place portal → Anyone here**. Place another doorway on clear ground. B and a newly joined third visitor should see only the shared one. Try hiding it and blocking its owner. No navigation should occur without the visitor choosing to travel.
6. Have B and the third visitor follow the shared link first. A must stay until both have left: the portal disappears when its owner leaves. Verify the destination origin at confirmation. Join them in Greenhouse. There is no permanent portal back.

## Verify friends before sharing a link

1. Use two Chrome profiles with [Personal Client 0.3.0](https://github.com/arteeh/a-worlds/releases/tag/client-v0.3.0). In each trusted toolbar popup, open **Identity → Generate local key** and check **Identity** for Hub. It starts unchecked. The key stays with that extension installation; the fingerprint can link visits across approved sites.
2. Compare fingerprints over a channel you already trust. Display names are not proof of identity. On Hub, open **M → Identity** and request friendship. Both visitors confirm the expected key in their own toolbar popups. A third, anonymous visitor should not be listed as a friend.
3. Choose **Saved sites → Place portal → Friends**. Your friend should see it; the third visitor should not receive its URL. This controls delivery, not destination access. A site you visit can see links you place, and someone who saw a link can keep or forward it.
4. Visit Greenhouse together. It should not receive your identity until separately approved. After approval, the same contact should be recognized. Remove the contact in either popup and check both sides lose mutual status.
5. For actual restricted room entry, run the [separate invitation prototype](invitations.md#reproduce-the-private-room-check). This is a developer demo, not an invitation button on the two public sites.

## What was exercised

Bedrock Chromium, isolated HTTPS site fixtures, a local EasyRTC container and local TURN: three participants plus a separate room, interpolated pose, disconnect cleanup, signaling reconnect with a new peer ID, nominated relay-to-relay ICE pair, and real WebRTC voice tracks from a synthetic microphone. Switching off stopped capture. Eris v6 rendered on another client after both URL consent and a 222-chunk nearby transfer. The late visitor saw the shared portal, not the private one. See the [library map](../libraries/) for integration details.

With three fresh Chromium profiles, the two extension users approved each other on one origin, reverified on the other and lost mutual status on removal. The third profile received no destination in portal messages. Chrome host access was pregranted for these test origins; the extension popup grants, key generation, confirmations and removal ran in the actual extension.

Still check on physical devices: spatial sound quality, microphone echo and push-to-talk ergonomics, controller accuracy and immersive re-entry after cross-site travel. A local forced relay isn't a test across two independent networks.
