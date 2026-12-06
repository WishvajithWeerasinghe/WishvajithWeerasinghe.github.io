import { defineConfig } from "astro/config";
import tailwindcss from "@tailwindcss/vite";
import importProjects from "./tools/import-projects.mjs";
import editContent from "./tools/edit-content.mjs";

export default defineConfig({
  site: "https://wishvajithweerasinghe.work",

  integrations: [importProjects(), editContent()],

  vite: {
    plugins: [tailwindcss()],
  },
});