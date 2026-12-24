import { defineConfig } from "vite";
import { rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

export default defineConfig({
  plugins: [
    {
      name: "texture-edition-assets",
      closeBundle() {
        // Raw source images are build inputs, not runtime downloads.
        rmSync(fileURLToPath(new URL("./dist/textures", import.meta.url)), {
          recursive: true,
          force: true,
        });
        if (process.env.VITE_EARTHTIME_TERRAIN === "false") {
          rmSync(fileURLToPath(new URL("./dist/terrain", import.meta.url)), {
            recursive: true,
            force: true,
          });
        }
      },
    },
  ],
});
