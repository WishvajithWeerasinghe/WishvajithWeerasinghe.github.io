import { defineConfig } from "astro/config";
import tailwindcss from "@tailwindcss/vite";
import importProjects from "./tools/import-projects.mjs";

export default defineConfig({
  site: "https://wishvajithweerasinghe.work",

  integrations: [importProjects()],

  vite: {
    plugins: [tailwindcss()],
  },
});