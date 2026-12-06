// Dev-only Astro integration: adds POST /__import-projects to the local dev server.
// It turns a CSV or PDF (plus optional cover images) into src/content/projects/*.md
// and src/assets/projects/*. It is never part of the production build, so the
// public site has no import button and no upload endpoint.
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const CATEGORIES = ["AI & ML", "Embedded Systems", "Web Development"];
const IMAGE_EXT = new Set([".png", ".jpg", ".jpeg", ".webp", ".avif", ".gif"]);
const MAX_BODY = 60 * 1024 * 1024;

export default function importProjects() {
  let root;
  return {
    name: "import-projects",
    hooks: {
      "astro:config:setup": ({ command, config }) => {
        if (command !== "dev") return;
        root = fileURLToPath(config.root);
      },
      "astro:server:setup": ({ server }) => {
        server.middlewares.use("/__import-projects", (req, res) => handle(req, res, root));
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
  if (req.method !== "POST" || !["localhost", "127.0.0.1", "[::1]"].includes(host)) return send(403, { error: "Not allowed." });
  try {
    const payload = JSON.parse(await readBody(req));
    const file = payload.file;
    const images = new Map((payload.images || []).map((i) => [i.name.toLowerCase(), i]));
    const ext = path.extname(file.name).toLowerCase();
    const bytes = Buffer.from(file.data, "base64");

    let rows;
    if (ext === ".csv") rows = rowsFromCsv(bytes.toString("utf8"));
    else if (ext === ".pdf") rows = [await rowFromPdf(bytes)];
    else return send(400, { error: "Choose a .csv or .pdf file." });
    if (!rows.length) return send(400, { error: "No projects found in that file." });

    const contentDir = path.join(root, "src/content/projects");
    const assetDir = path.join(root, "src/assets/projects");
    await fs.mkdir(assetDir, { recursive: true });
    const results = [];
    const lone = images.size === 1 && rows.length === 1 ? [...images.values()][0] : null;

    for (const row of rows) {
      if (!row.title) { results.push({ title: "(untitled row)", status: "skipped", note: "no title" }); continue; }
      const slug = slugify(row.title);
      const target = path.join(contentDir, `${slug}.md`);
      if (!payload.overwrite && (await exists(target))) {
        results.push({ title: row.title, status: "skipped", note: "already exists (tick overwrite to replace)" });
        continue;
      }
      const img = (row.image && images.get(path.basename(row.image).toLowerCase())) || lone;
      let imagePath = "";
      if (img && IMAGE_EXT.has(path.extname(img.name).toLowerCase())) {
        const fileName = `${slug}${path.extname(img.name).toLowerCase()}`;
        await fs.writeFile(path.join(assetDir, fileName), Buffer.from(img.data, "base64"));
        imagePath = `../../assets/projects/${fileName}`;
      }
      await fs.writeFile(target, toMarkdown(row, imagePath));
      results.push({ title: row.title, status: "added", note: imagePath ? "with cover image" : row.image ? `image "${row.image}" not uploaded` : "no cover image" });
    }
    send(200, { results });
  } catch (err) {
    send(500, { error: String(err?.message || err) });
  }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => { size += c.length; if (size > MAX_BODY) { reject(new Error("Upload too large.")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

const exists = (p) => fs.access(p).then(() => true, () => false);
const slugify = (s) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "project";
const yamlStr = (s) => JSON.stringify(String(s));
const splitList = (s) => String(s || "").split(/[,;|]/).map((t) => t.trim()).filter(Boolean);
const truthy = (s) => /^(true|yes|1)$/i.test(String(s || "").trim());

// Maps whatever is written in the CSV/PDF onto one of the three categories.
function normalizeCategory(raw) {
  const c = String(raw || "").toLowerCase();
  if (/(ai|ml|machine|learning|artificial|intelligen)/.test(c)) return CATEGORIES[0];
  if (/embedded|iot|hardware|robot|arduino|firmware|microcontroller/.test(c)) return CATEGORIES[1];
  return CATEGORIES[2];
}

function toMarkdown(r, imagePath) {
  const lines = ["---", `title: ${yamlStr(r.title)}`, `description: ${yamlStr(r.description || "")}`, `category: ${yamlStr(normalizeCategory(r.category))}`];
  const tags = splitList(r.tags);
  lines.push(`tags: [${tags.map(yamlStr).join(", ")}]`);
  if (r.order && !Number.isNaN(Number(r.order))) lines.push(`order: ${Number(r.order)}`);
  if (imagePath) {
    lines.push(`image: ${imagePath}`);
    if (r.imageAlt || r.imagealt) lines.push(`imageAlt: ${yamlStr(r.imageAlt || r.imagealt)}`);
  }
  if (/^https?:\/\//.test(r.demo || "")) lines.push(`demo: ${yamlStr(r.demo.trim())}`);
  if (/^https?:\/\//.test(r.repo || "")) lines.push(`repo: ${yamlStr(r.repo.trim())}`);
  if (truthy(r.sample)) lines.push("sample: true");
  if (truthy(r.draft)) lines.push("draft: true");
  lines.push("---", "", (r.body || r.description || "").trim(), "");
  return lines.join("\n");
}

// ---- CSV: first row is the header. Columns: title, description, category, tags,
// order, image, imageAlt, demo, repo, body, sample, draft (any subset, any order).
function rowsFromCsv(text) {
  const table = [];
  let row = [], cell = "", quoted = false;
  text = text.replace(/^﻿/, "");
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((v) => v.trim())) table.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((v) => v.trim())) table.push(row);
  if (table.length < 2) return [];
  const header = table[0].map((h) => h.trim().toLowerCase().replace(/[\s_-]/g, ""));
  const keys = { imagealt: "imageAlt" };
  return table.slice(1).map((cells) => {
    const obj = {};
    header.forEach((h, i) => { obj[keys[h] || h] = (cells[i] ?? "").trim(); });
    return obj;
  });
}

// ---- PDF: one project per file. Use "Title: ...", "Description: ...", "Category: ...",
// "Tags: ...", "Demo: ...", "Repo: ...", "Image: ..." lines; everything after "Details:"
// (or all the other text) becomes the project write-up. Without labels, the first line is
// the title and the next paragraph is the description.
async function rowFromPdf(bytes) {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  const { text } = await extractText(pdf, { mergePages: true });
  const lines = String(text).split(/\r?\n/).map((l) => l.trim());
  const known = ["title", "description", "category", "tags", "order", "demo", "repo", "image", "imagealt", "sample", "draft"];
  const row = {};
  const rest = [];
  let inDetails = false;
  for (const line of lines) {
    const m = line.match(/^([A-Za-z ]+?)\s*:\s*(.*)$/);
    const key = m && m[1].toLowerCase().replace(/\s/g, "");
    if (!inDetails && m && known.includes(key)) row[key === "imagealt" ? "imageAlt" : key] = m[2];
    else if (!inDetails && m && ["details", "body", "about"].includes(key)) { inDetails = true; if (m[2]) rest.push(m[2]); }
    else rest.push(line);
  }
  const paragraphs = rest.join("\n").split(/\n{2,}/).map((p) => p.replace(/\n/g, " ").trim()).filter(Boolean);
  if (!row.title) row.title = paragraphs.shift() || "";
  if (!row.description) row.description = inDetails ? "" : (paragraphs.shift() || "");
  row.body = paragraphs.join("\n\n");
  return row;
}
