# Feedback

What players have noticed, waiting to be dealt with. Newest first. When something is fixed, remove it here and say so in the commit.

## Desktop (16 December 2026, Windows, first install outside the development Mac)

- **The header and the footer's button bar take too much space.** On a desktop screen they eat a large share of the map. They are sized for a phone; on a wide or tall window they could be smaller, or float as compact bars.
- **Zooming out is too limited.** The player wants to see much more of the world at once. Today the zoom is capped at `ZOOM_MAX = 9` in `apps/client/src/scene/world3d.ts`, chosen so an emblem stays readable on a phone; shadows also stop being drawn past `SHADOW_MAX_ZOOM`. On desktop the cap could be much higher (or depend on the screen size), with what is drawn far out kept cheap.
