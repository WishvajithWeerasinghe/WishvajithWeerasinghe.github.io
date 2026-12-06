// Spread onto an element to make it editable in dev (`npm run dev`) via the "Edit page" button.
//   <h1 {...editable("projects/my-project.md", "title")}>
// Renders nothing in production builds. Use mode "markdown" for long body text.
export const editable = (file: string, field: "title" | "description" | "note" | "body", mode?: "markdown") =>
  import.meta.env.DEV ? { "data-edit": field, "data-file": file, "data-edit-mode": mode } : {};
