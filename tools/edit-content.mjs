// Dev-only Astro integration: powers the on-page "Edit page" mode (src/components/DevEditor.astro).
//   GET  /__edit-content?file=projects/x.md   -> { body } raw markdown body
//   POST /__edit-content  { file, changes }   -> writes title/description/note/body back to the .md file
//   POST /__edit-content/update-article { id, fields, body, image, move, remove } -> edits, reorders or deletes an article
//   POST /__edit-content/new-article { title, description, category, date, size, body, image } -> creates src/content/articles/<slug>.md
// It only exists in `npm run dev`, only answers on localhost, and can only touch
// src/content/{projects,explore,achievements,articles}/<name>.md.
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const FIELDS = new Set(["title", "description", "note"]);
const IMAGE_EXT = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif", ".svg"]);
const FILE_RE = /^(projects|explore|achievements|articles)\/[A-Za-z0-9._-]+\.md$/;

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
    if (req.method === "POST" && req.url.startsWith("/media")) {
      // Raw file upload: /media?kind=cover|video|inline&file=projects/x.md&name=clip.mp4
      const q = new URL(req.url, "http://localhost").searchParams;
      return send(200, await saveMedia(root, q, await readBuffer(req, 300 * 1024 * 1024)));
    }
    if (req.method === "POST" && req.url.startsWith("/update-article")) {
      return send(200, await updateArticle(root, JSON.parse(await readBody(req, 30 * 1024 * 1024))));
    }
    if (req.method === "POST" && req.url.startsWith("/reorder-articles")) {
      return send(200, await reorderArticles(root, JSON.parse(await readBody(req))));
    }
    if (req.method === "POST" && req.url.startsWith("/article-sort")) {
      const { mode } = JSON.parse(await readBody(req));
      if (!["custom", "newest", "oldest"].includes(mode)) return send(400, { error: "Unknown sort mode." });
      await fs.writeFile(path.join(root, "src/data/articles-sort.json"), JSON.stringify({ mode }, null, 2) + "\n", "utf8");
      return send(200, { ok: true });
    }
    if (req.method === "POST" && req.url.startsWith("/new-article")) {
      return send(200, await createArticle(root, JSON.parse(await readBody(req, 30 * 1024 * 1024))));
    }
    if (req.method === "POST" && req.url.startsWith("/linkedin")) {
      const { file, url } = JSON.parse(await readBody(req));
      if (!/^projects\//.test(String(file))) throw new Error("LinkedIn import only works for projects.");
      return send(200, await importLinkedIn(root, file, String(url || "").trim()));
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

// ---- New article ---------------------------------------------------------
// Writes a new article file. The cover photo (optional) goes to src/assets/articles/.
// The new article gets an "order" just below the current lowest, so it shows first (featured).
async function createArticle(root, input) {
  const clean = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
  const title = clean(input.title);
  const description = clean(input.description);
  if (!title) throw new Error("Please add a title.");
  if (!description) throw new Error("Please add a short description.");

  const dir = path.join(root, "src/content/articles");
  await fs.mkdir(dir, { recursive: true });
  const existing = (await fs.readdir(dir)).filter((f) => f.endsWith(".md") && !f.startsWith("_"));
  const orders = [];
  for (const f of existing) {
    const m = (await fs.readFile(path.join(dir, f), "utf8")).match(/^order:\s*(-?\d+)/m);
    if (m) orders.push(Number(m[1]));
  }
  const order = (orders.length ? Math.min(...orders) : 1) - 1;

  const base = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "article";
  let slug = base;
  for (let n = 2; existing.includes(slug + ".md"); n++) slug = `${base}-${n}`;

  const lines = [`title: ${JSON.stringify(title)}`, `description: ${JSON.stringify(description)}`, `category: ${JSON.stringify(clean(input.category) || "Article")}`];
  const date = clean(input.date);
  if (date) lines.push(`date: ${JSON.stringify(date)}`);
  const size = ["banner", "large", "wide", "medium", "small"].includes(input.size) ? input.size : "medium";
  lines.push(`size: ${size}`, `order: ${order}`, `added: ${JSON.stringify(new Date().toISOString())}`);

  if (input.image?.data) {
    const ext = path.extname(String(input.image.name)).toLowerCase();
    if (![".png", ".jpg", ".jpeg", ".webp", ".avif"].includes(ext)) throw new Error("Cover photo must be a png, jpg, webp or avif image.");
    await fs.mkdir(path.join(root, "src/assets/articles"), { recursive: true });
    await fs.writeFile(path.join(root, "src/assets/articles", slug + ext), Buffer.from(input.image.data, "base64"));
    lines.push(`image: ${JSON.stringify(`../../assets/articles/${slug}${ext}`)}`, `imageAlt: ${JSON.stringify(title)}`);
  }

  const body = keepBlankLines(String(input.body ?? "")) || "Write your article here.";
  await fs.writeFile(path.join(dir, slug + ".md"), ["---", ...lines, "---", "", body, ""].join("\n"), "utf8");
  return { ok: true, slug };
}

// Edits an existing article from the Experience page: text fields, size, cover photo,
// body, position (move earlier/later) or removal.
async function updateArticle(root, input) {
  const id = String(input.id ?? "");
  const file = resolve(root, `articles/${id}.md`);
  const dir = path.dirname(file);
  if (input.remove) {
    await fs.unlink(file);
    return { ok: true };
  }
  const { head, body, eol } = split(await fs.readFile(file, "utf8"));
  let lines = head.split(/\r?\n/);
  const clean = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
  const f = input.fields || {};
  if ("title" in f) { if (!clean(f.title)) throw new Error("Please add a title."); lines = setField(lines, "title", clean(f.title)); }
  if ("description" in f) { if (!clean(f.description)) throw new Error("Please add a short description."); lines = setField(lines, "description", clean(f.description)); }
  if ("category" in f) lines = setField(lines, "category", clean(f.category) || "Article");
  if ("date" in f) lines = setField(lines, "date", clean(f.date));
  if (["banner", "large", "wide", "medium", "small"].includes(f.size)) lines = setField(lines, "size", f.size);

  if (input.image?.data) {
    const ext = path.extname(String(input.image.name)).toLowerCase();
    if (![".png", ".jpg", ".jpeg", ".webp", ".avif"].includes(ext)) throw new Error("Cover photo must be a png, jpg, webp or avif image.");
    await fs.mkdir(path.join(root, "src/assets/articles"), { recursive: true });
    await fs.writeFile(path.join(root, "src/assets/articles", id + ext), Buffer.from(input.image.data, "base64"));
    lines = setField(lines, "image", `../../assets/articles/${id}${ext}`);
    if (!lines.some((l) => l.startsWith("imageAlt:"))) lines = setField(lines, "imageAlt", clean(f.title) || id);
  }
  const newBody = typeof input.body === "string" ? keepBlankLines(input.body) || body : body;
  await fs.writeFile(file, ["---", ...lines, "---", "", newBody, ""].join(eol), "utf8");

  if (input.move === "up" || input.move === "down") {
    // Give every article a clean 1, 2, 3… order (current order, ties by name), then swap neighbours.
    const items = [];
    for (const name of (await fs.readdir(dir)).filter((n) => n.endsWith(".md") && !n.startsWith("_")).sort()) {
      const text = await fs.readFile(path.join(dir, name), "utf8");
      items.push({ name, order: Number((text.match(/^order:\s*(-?\d+)/m) || [])[1] ?? 100) });
    }
    items.sort((a, b) => a.order - b.order);
    const i = items.findIndex((x) => x.name === id + ".md");
    const j = input.move === "up" ? i - 1 : i + 1;
    if (j >= 0 && j < items.length) [items[i], items[j]] = [items[j], items[i]];
    for (const [n, item] of items.entries()) {
      const p = path.join(dir, item.name);
      const parts = split(await fs.readFile(p, "utf8"));
      const next = setField(parts.head.split(/\r?\n/), "order", 0).map((l) => (l.startsWith("order:") ? `order: ${n + 1}` : l));
      await fs.writeFile(p, ["---", ...next, "---", "", parts.body, ""].join(parts.eol), "utf8");
    }
  }
  return { ok: true };
}

// Saves a drag-and-drop arrangement: ids is the full list of article ids in the wanted order.
async function reorderArticles(root, input) {
  const dir = path.join(root, "src/content/articles");
  const ids = Array.isArray(input.ids) ? input.ids.map(String) : [];
  for (const [n, id] of ids.entries()) {
    if (!/^[A-Za-z0-9._-]+$/.test(id)) throw new Error("Bad article id.");
    const p = path.join(dir, id + ".md");
    const parts = split(await fs.readFile(p, "utf8"));
    const lines = parts.head.split(/\r?\n/);
    const next = lines.some((l) => l.startsWith("order:")) ? lines.map((l) => (l.startsWith("order:") ? `order: ${n + 1}` : l)) : [...lines, `order: ${n + 1}`];
    await fs.writeFile(p, ["---", ...next, "---", "", parts.body, ""].join(parts.eol), "utf8");
  }
  return { ok: true };
}

// ---- Project media ----------------------------------------------------------
// cover  -> src/assets/projects/<id>.<ext>, sets image/imageAlt in the project's front matter
// video  -> public/media/<id>.<ext>, sets hoverVideo (the clip that plays when a card is hovered)
// inline -> public/uploads/<name>, returned so the editor can put it in the page body
// remove-cover / remove-video clear the field (the files stay on disk).
const VIDEO_EXT = new Set([".mp4", ".webm", ".mov", ".m4v"]);
const COVER_EXT = new Set([".png", ".jpg", ".jpeg", ".webp", ".avif"]);
async function saveMedia(root, q, buf) {
  const kind = q.get("kind");
  const file = q.get("file") || "";
  const name = String(q.get("name") || "");
  const ext = path.extname(name).toLowerCase();
  const slugOf = (n) => path.basename(n, path.extname(n)).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50) || "file";

  if (kind === "inline") {
    if (!IMAGE_EXT.has(ext) && !VIDEO_EXT.has(ext)) throw new Error("Choose an image or an mp4/webm video.");
    const dir = path.join(root, "public/uploads");
    await fs.mkdir(dir, { recursive: true });
    let out = slugOf(name) + ext;
    for (let n = 2; await fs.access(path.join(dir, out)).then(() => true, () => false); n++) out = `${slugOf(name)}-${n}${ext}`;
    await fs.writeFile(path.join(dir, out), buf);
    return { ok: true, src: "/uploads/" + out };
  }

  if (!/^projects\//.test(file)) throw new Error("Cover images and hover videos are only for projects.");
  const target = resolve(root, file);
  const id = path.basename(file, ".md");
  const { head, body, eol } = split(await fs.readFile(target, "utf8"));
  let lines = head.split(/\r?\n/);
  const drop = (key) => { lines = lines.filter((l, i, a) => !(l.startsWith(key + ":") || (/^\s+\S/.test(l) && a.slice(0, i).reverse().find((x) => !/^\s+\S/.test(x))?.startsWith(key + ":")))); };

  if (kind === "cover") {
    if (!COVER_EXT.has(ext)) throw new Error("Cover must be a png, jpg, webp or avif image.");
    await fs.mkdir(path.join(root, "src/assets/projects"), { recursive: true });
    await fs.writeFile(path.join(root, "src/assets/projects", id + ext), buf);
    lines = setField(lines, "image", `../../assets/projects/${id}${ext}`);
    if (!lines.some((l) => l.startsWith("imageAlt:"))) lines = setField(lines, "imageAlt", (lines.find((l) => l.startsWith("title:")) || "").replace(/^title:\s*"?|"?$/g, "") || id);
  } else if (kind === "video") {
    if (!VIDEO_EXT.has(ext)) throw new Error("Hover clip must be an mp4, webm, mov or m4v video.");
    await fs.mkdir(path.join(root, "public/media"), { recursive: true });
    await fs.writeFile(path.join(root, "public/media", id + ext), buf);
    lines = setField(lines, "hoverVideo", `media/${id}${ext}`);
  } else if (kind === "remove-cover") { drop("image"); drop("imageAlt"); }
  else if (kind === "remove-video") drop("hoverVideo");
  else throw new Error("Unknown media action.");

  await fs.writeFile(target, ["---", ...lines, "---", "", body, ""].join(eol), "utf8");
  return { ok: true };
}

function readBuffer(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => { size += c.length; if (size > limit) { reject(new Error("File too large.")); req.destroy(); return; } chunks.push(c); });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

// ---- LinkedIn import -------------------------------------------------------
// Reads a public LinkedIn post (its JSON-LD / Open Graph data), saves the first picture as the
// project cover (src/assets/projects/), extra pictures to public/uploads/, and writes the post
// text as the project body. Title and description stay as they are, so you can fine-tune
// everything afterwards with "Edit page".
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
const MIME_EXT = { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "image/gif": ".gif", "image/avif": ".avif" };

async function importLinkedIn(root, file, url) {
  let u;
  try { u = new URL(url); } catch { throw new Error("That is not a valid link."); }
  if (u.protocol !== "https:" || !/(^|\.)linkedin\.com$/i.test(u.hostname)) throw new Error("Paste a linkedin.com post link.");

  const target = resolve(root, file);
  const id = path.basename(file, ".md");
  const res = await fetch(u, { headers: { "User-Agent": UA, "Accept-Language": "en-US,en;q=0.9", Accept: "text/html" }, redirect: "follow" });
  if (!res.ok) throw new Error(`LinkedIn answered ${res.status}. The post must be public (try opening it in a private window).`);
  const html = await res.text();

  const meta = (name) => {
    const m = html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${name}["'][^>]*content=["']([^"']*)["']`, "i"))
      || html.match(new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${name}["']`, "i"));
    return m ? decodeEntities(m[1]) : "";
  };
  let ld = {};
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const data = JSON.parse(m[1]);
      const hit = [].concat(data["@graph"] || data).find((x) => x && (x.articleBody || x.image));
      if (hit) { ld = hit; break; }
    } catch { /* ignore */ }
  }

  const text = String(ld.articleBody || ld.text || meta("og:description") || "").replace(/\r/g, "").trim();
  const urls = [];
  const add = (v) => { if (typeof v === "string") urls.push(v); else if (Array.isArray(v)) v.forEach(add); else if (v && v.url) add(v.url); };
  add(ld.image); add(meta("og:image"));
  const images = [...new Set(urls.map(decodeEntities).filter((x) => /^https:\/\//.test(x)))].slice(0, 8);
  if (!text && !images.length) throw new Error("Couldn't read that post. LinkedIn may be asking for a login, so make sure the post is public.");

  const saved = [];
  for (const [i, src] of images.entries()) {
    try {
      const r = await fetch(src, { headers: { "User-Agent": UA } });
      const ext = MIME_EXT[(r.headers.get("content-type") || "").split(";")[0].trim()];
      if (!r.ok || !ext) continue;
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length > 15 * 1024 * 1024) continue;
      const first = !saved.length;
      const dir = path.join(root, first ? "src/assets/projects" : "public/uploads");
      await fs.mkdir(dir, { recursive: true });
      const name = first ? `${id}${ext}` : `${id}-linkedin-${i}${ext}`;
      await fs.writeFile(path.join(dir, name), buf);
      saved.push(first ? { cover: `../../assets/projects/${name}` } : { extra: `/uploads/${name}` });
    } catch { /* skip this picture */ }
  }

  const original = await fs.readFile(target, "utf8");
  const { head, body: oldBody, eol } = split(original);
  let lines = setField(head.split(/\r?\n/), "linkedin", u.toString());
  const cover = saved.find((s) => s.cover)?.cover;
  if (cover) {
    lines = setField(lines, "image", cover);
    if (!lines.some((l) => l.startsWith("imageAlt:"))) lines = setField(lines, "imageAlt", meta("og:title") || "Project image");
  }
  const paragraphs = text.split(/\n+/).map((l) => l.trim()).filter(Boolean).join("\n\n");
  const gallery = saved.filter((s) => s.extra)
    .map((s) => `<img src="${s.extra}" alt="" data-w="60" data-align="center" style="width:60%;max-width:100%;height:auto;display:block;margin:1rem auto">`).join("\n\n");
  const body = [paragraphs, gallery].filter(Boolean).join("\n\n") || oldBody;
  await fs.writeFile(target, ["---", ...lines, "---", "", body, ""].join(eol), "utf8");
  return { ok: true, images: saved.length, textLength: text.length };
}

function decodeEntities(s) {
  return s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d));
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
