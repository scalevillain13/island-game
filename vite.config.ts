import { defineConfig } from "vite";

// Kept intentionally minimal: no plugins, no framework integration.
// base: "./" for local/Yandex; GitHub Pages project site uses VITE_BASE_PATH.
export default defineConfig({
  base: process.env.VITE_BASE_PATH ?? "./",
  server: {
    // Bind both IPv4 and IPv6 loopback — on some Windows setups the default
    // "localhost"-only bind resolves to IPv6 only, which browsers requesting
    // 127.0.0.1 can't reach (shows up as ERR_CONNECTION_REFUSED).
    host: true,
    watch: {
      // Windows locks files while they are being copied into the project root;
      // watching them crashes Vite with EBUSY.
      ignored: [
        "**/*.wav",
        "**/*.mp3",
        "**/top-down-grassland.png",
        "**/CampFire.png",
        "**/campfires_PNG.png",
        "**/Tilemap+Sprites.png",
        "**/Nature_MP*.png",
        "**/butterfly*.png",
        "**/punyworld-overworld-tileset.png",
      ],
    },
  },
  build: {
    target: "es2020",
    assetsInlineLimit: 0,
  },
});
