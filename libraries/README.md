# Libraries

Design notes only. There are no packages or script URLs to install yet.

| Library | Responsibility | First test |
| --- | --- | --- |
| [controls](controls/) | Movement and input | Walk on both a flat disc and a baked navigation mesh. |
| [avatar](avatar/) | Local embodiment | See tracked hands in a mirror with networking disabled. |
| [menu](menu/) | In-scene commands and saved sites | Choose a destination with a controller, touch or mouse. |
| [portals](portals/) | Placement and deliberate traversal | Place a link and follow it without a room server. |

Keep examples runnable independently. Each folder should eventually document its public API, dependencies, tested versions, a minimal example and how to remove the component cleanly. Add a link here and in the root map as new libraries land.

[Multiplayer and voice](https://github.com/arteeh/a-worlds/issues/3) will build on local features, not the other way around.
