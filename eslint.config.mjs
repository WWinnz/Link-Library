// Lints the plugin with the same rule set the Obsidian Community directory's
// automated review is built on (eslint-plugin-obsidianmd, recommended config).
// Run from the project root (`npm run lint`) so manifest.json and LICENSE are checked too.
import { defineConfig, globalIgnores } from "eslint/config";
import obsidianmd from "eslint-plugin-obsidianmd";

export default defineConfig([
  // Build output and Node-side build/test scripts are not plugin code (the scanner skips them too).
  globalIgnores(["node_modules", "main.js", "esbuild.config.mjs", "scripts"]),
  ...obsidianmd.configs.recommended,
  {
    languageOptions: {
      parserOptions: {
        projectService: {
          allowDefaultProject: ["eslint.config.*"]
        }
      }
    }
  }
]);
