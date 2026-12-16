import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";

const studioVersion = JSON.parse(
  readFileSync(new URL("./node_modules/@hyperframes/studio/package.json", import.meta.url), "utf8"),
).version as string;

export default defineConfig({
  root: "web",
  base: "/",
  plugins: [react()],
  define: {
    // FuturEvoCut keeps everything on this computer: turn off HyperFrames Studio's
    // usage analytics and feedback prompts at build time.
    "import.meta.env.VITE_HYPERFRAMES_NO_TELEMETRY": JSON.stringify("1"),
    "import.meta.env.VITE_HYPERFRAMES_NO_FEEDBACK": JSON.stringify("1"),
    __STUDIO_VERSION__: JSON.stringify(`futurevocut+${studioVersion}`),
  },
  build: {
    outDir: "../dist/web",
    emptyOutDir: true,
    // Our own folder name, so our files never collide with paths the HyperFrames server owns.
    assetsDir: "fec-assets",
    chunkSizeWarningLimit: 20000,
  },
});
