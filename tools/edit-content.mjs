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
