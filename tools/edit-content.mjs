// Dev-only Astro integration: powers the on-page "Edit page" mode (src/components/DevEditor.astro).
//   GET  /__edit-content?file=projects/x.md   -> { body } raw markdown body
//   POST /__edit-content  { file, changes }   -> writes title/description/note/body back to the .md file
// It only exists in `npm run dev`, only answers on localhost, and can only touch
// src/content/{projects,explore,achievements}/<name>.md.
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const FIELDS = new Set(["title", "description", "note"]);
const IMAGE_EXT = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif", ".svg"]);
const FILE_RE = /^(projects|explore|achievements)\/[A-Za-z0-9._-]+\.md$/;

export default function editContent() {
  let root;
  return {
    name: "edit-content",
    hooks: {
      "astro:config:setup": ({ command, config }) => {
        if (command !== "dev") return;
        root = fileURLToPath(config.root);
      },
      "astro:server:setup": ({ server }) => {
        server.middlewares.use("/__edit-content", (req, res) => handle(req, res, root));
      },
    },
  };
}

async function handle(req, res, root) {
  const send = (status, body) => {
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(body));
  };
  const host = (req.headers.host || "").split(":")[0];
  if (!["localhost", "127.0.0.1", "[::1]"].includes(host)) return send(403, { error: "Not allowed." });

  try {
    if (req.method === "POST" && req.url.startsWith("/upload")) {
      const { name, data } = JSON.parse(await readBody(req, 30 * 1024 * 1024));
      const ext = path.extname(String(name)).toLowerCase();
      if (!IMAGE_EXT.has(ext)) return send(400, { error: "Choose a png, jpg, webp, gif, avif or svg image." });
      const base = path.basename(String(name), path.extname(String(name))).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50) || "image";
      const dir = path.join(root, "public/uploads");
      await fs.mkdir(dir, { recursive: true });
      let file = base + ext;
      for (let n = 2; await fs.access(path.join(dir, file)).then(() => true, () => false); n++) file = `${base}-${n}${ext}`;
      await fs.writeFile(path.join(dir, file), Buffer.from(data, "base64"));
      return send(200, { src: "/uploads/" + file });
    }
    if (req.method === "GET") {
      const file = new URL(req.url, "http://localhost").searchParams.get("file") || "";
      const { body } = split(await fs.readFile(resolve(root, file), "utf8"));
      return send(200, { body });
    }
    if (req.method !== "POST") return send(405, { error: "Use GET or POST." });

    const { file, changes } = JSON.parse(await readBody(req));
    const target = resolve(root, file);
    const { head, body, eol } = split(await fs.readFile(target, "utf8"));
    let lines = head.split(/\r?\n/);
    let newBody = body;

    for (const [key, value] of Object.entries(changes || {})) {
      if (typeof value !== "string") continue;
      if (key === "body") newBody = keepBlankLines(value);
      else if (FIELDS.has(key)) lines = setField(lines, key, value.replace(/\s+/g, " ").trim());
    }

    const out = ["---", ...lines, "---", "", newBody, ""].join(eol);
    await fs.writeFile(target, out, "utf8");
    send(200, { ok: true });
  } catch (error) {
    send(400, { error: error instanceof Error ? error.message : "Could not save." });
  }
}

// Markdown collapses extra blank lines, so each one beyond the paragraph break
// is saved as a <br> paragraph, which renders as a visible blank line.
function keepBlankLines(text) {
  return text
    .replace(/\r\n/g, "\n")
    .replace(/\n[ \t]+(?=\n)/g, "\n")
    .trim()
    .replace(/\n{3,}/g, (run) => "\n\n" + "<br>\n\n".repeat(run.length - 2));
}

function resolve(root, file) {
  if (!FILE_RE.test(file)) throw new Error("Invalid file.");
  return path.join(root, "src/content", file);
}

// Splits "---\nfront matter\n---\nbody" into its parts.
function split(text) {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) throw new Error("No front matter found.");
  return { head: match[1], body: match[2].trim(), eol: text.includes("\r\n") ? "\r\n" : "\n" };
}

// Replaces `key: value` (and any indented continuation lines), or adds it if missing.
function setField(lines, key, value) {
  const line = `${key}: ${JSON.stringify(value)}`;
  const i = lines.findIndex((l) => l.startsWith(`${key}:`));
  if (i === -1) return [...lines, line];
  let end = i + 1;
  while (end < lines.length && /^\s+\S/.test(lines[end])) end++;
  return [...lines.slice(0, i), line, ...lines.slice(end)];
}

function readBody(req, limit = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) { reject(new Error("Too large.")); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}
