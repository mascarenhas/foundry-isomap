import { readFileSync, statSync } from "node:fs";
import { posix as path } from "node:path";
import { Marked } from "marked";

const references = new Map([
  ["map-format.md", "/docs/maps/"], ["tileset-format.md", "/docs/tilesets/"],
  ["spritesheet-format.md", "/docs/spritesheets/"], ["studio.md", "/docs/studio/"], ["mcp.md", "/docs/mcp/"],
]);
const layouts = new Map([
  ["/", "home"], ["/editor/", "studio"], ["/tuner/", "studio"], ["/guide/", "page"], ["/install/", "page"],
  ["/gallery/", "gallery"], ["/samples/", "page"], ["/404.html", "404"], ["/docs/tuning/", "page"],
  ...Array.from(references.values(), url => [url, "page"]),
]);
const groups = new Set(["main", "docs", "apps", "footer", "hidden"]);
const repo = "https://github.com/mascarenhas/foundry-isomap/blob/main/";
const read = file => readFileSync(file, "utf8");
const entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escape = text => text.replace(/[&<>"']/g, c => entities[c]);
const nonempty = value => typeof value === "string" && value.trim().length > 0;

export function navManifest(json) {
  const nav = JSON.parse(json);
  const missing = new Set(layouts.keys());
  if (!Array.isArray(nav)) throw Error("Expected a navigation array");
  for (const row of nav) {
    if (!missing.delete(row.path) || row.layout !== layouts.get(row.path) || !groups.has(row.group)
        || !nonempty(row.label) || !nonempty(row.source) || !/^(?:[\w-]+\/)*[\w-]+\.md$/.test(row.source)) {
      throw Error(`Duplicate or invalid route: ${row.path}`);
    }
  }
  if (missing.size) throw Error(`Missing routes: ${[...missing].join(", ")}`);
  return nav;
}

export function frontmatter(source, route) {
  const m = /^---\r?\n([\s\S]+?)\r?\n---(?:\r?\n|$)/.exec(source);
  if (!m) throw Error(`Missing JSON frontmatter on ${route}`);
  const { title, description, reference } = JSON.parse(m[1]);
  if (!nonempty(title) || !nonempty(description)) throw Error(`Missing title or description on ${route}`);
  if (reference !== undefined && references.get(reference) !== route) throw Error(`Invalid reference on ${route}`);
  if (!reference && [...references.values()].includes(route)) throw Error(`Missing reference on ${route}`);
  return { title, description, reference, markdown: source.slice(m[0].length) };
}

const readmeAnchors = new Map([
  ["installing", "/install/#installing-in-foundry-vtt-v14"], ["quick-start", "/install/#quick-start"],
  ["troubleshooting", "/install/#troubleshooting"], ["client-settings-toolbar-and-map-features", "/install/#client-settings-and-performance"],
  ["controls-keybindings-and-settings", "/guide/#pointer-controls"],
  ["simplified-token-hud-and-condition-icons", "/guide/#token-hud-conditions-and-bloodsplats"],
  ["movement-rules-teleportation-semi-ghost-and-bloodsplats", "/guide/#movement-routing-and-facing"],
  ["lighting", "/guide/#lighting-vision-and-gm-tools"], ["limits", "/guide/#permissions-levels-vision-and-limits"],
  ["sharing-pointers-rulers-and-drag-previews", "/guide/#shared-pointers-and-drag-previews"],
]);

// Resolve URLs relative to their authored document, not the generated page's directory.
export function rewrite(href, source, image = false) {
  if (!href || href !== href.trim() || /[\\\x00-\x1f]|^\/\/|&#|&(?:colon|tab|newline);/i.test(href)) throw Error(`Unsafe URL in ${source}`);
  if (/^[a-z][\w+.-]*:/i.test(href)) {
    if (image || !/^https:\/\//i.test(href)) throw Error(`External embed or unsafe URL in ${source}`);
    const url = new URL(href);
    if (url.username || url.password) throw Error(`Unexpected URL credentials in ${source}`);
    return href;
  }
  if (href.startsWith("#") || href.startsWith("/")) return href;
  const [file, hash = ""] = href.split("#");
  const target = path.join(path.dirname(source), decodeURIComponent(file));
  const fragment = hash ? `#${hash}` : "";
  if (target === "README.md") return readmeAnchors.get(hash) || `/guide/${fragment}`;
  if (target === "shots/README.md") return `/gallery/${fragment}`;
  if (target.startsWith("doc/") && references.has(target.slice(4))) return references.get(target.slice(4)) + fragment;
  if (/^shots\/[\w.-]+\.png$/.test(target)) return `/${target}`;
  if (/^(?:module\/(?:tokens|maps)|examples\/scifi-dungeon\/(?:tokens|map)\/build)\/[\w-]+\.(png|zip)$/.test(target)) {
    return `/samples/${path.basename(target)}`;
  }
  if (!image && /^(?:src|packages|tools|studio)\/[\w./-]+$/.test(target) && statSync(target, { throwIfNoEntry: false })?.isFile()) {
    return repo + target + fragment;
  }
  throw Error(`No public mapping for ${href} in ${source}`);
}

function inlineText(tokens) {
  return tokens.map(token => token.tokens ? inlineText(token.tokens) : token.text || "").join("");
}

// One slug namespace per page, including headings duplicated across sections.
function slugger() {
  const used = new Set();
  return text => {
    const base = text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "").replaceAll(" ", "-") || "section";
    let slug = base;
    for (let i = 1; used.has(slug); ++i) slug = `${base}-${i}`;
    used.add(slug);
    return slug;
  };
}

export function article(markdown, source, reference, doc) {
  const slug = slugger();
  const render = (md, from, skipTitle) => {
    const links = [];
    const engine = new Marked({ gfm: true });
    engine.use({ renderer: {
      html: ({ raw }) => escape(raw),
      heading({ tokens, depth }) {
        const text = inlineText(tokens);
        const id = slug(text);
        if (depth === 1 && skipTitle) {
          skipTitle = false;
          return `<span id="${id}"></span>\n`;
        }
        if (depth === 2 || depth === 3) links.push(`<a href="#${id}" data-depth="${depth}">${escape(text)}</a>`);
        return `<h${depth} id="${id}">${this.parser.parseInline(tokens)}</h${depth}>\n`;
      },
      link({ href, tokens }) {
        return `<a href="${escape(rewrite(href, from))}">${this.parser.parseInline(tokens)}</a>`;
      },
      image({ href, tokens }) {
        return `<img src="${escape(rewrite(href, from, true))}" alt="${escape(inlineText(tokens))}" loading="lazy">`;
      },
    } });
    return { body: engine.parse(md), toc: links.join("\n") };
  };
  // The reference's existing anchor targets take precedence over a new intro heading.
  const appendix = reference ? render(doc, `doc/${reference}`, true) : { body: "", toc: "" };
  const intro = render(markdown, source, false);
  return { body: intro.body + appendix.body, toc: intro.toc + appendix.toc };
}

function navigation(nav, page) {
  const links = nav.filter(item => item.group !== "hidden").map(({ path, group, label }) => {
    const current = page.layout !== "studio" && path === page.path ? ' aria-current="page"' : "";
    return `<a href="${path}" data-group="${group}"${current}>${escape(label)}</a>`;
  });
  return `<nav aria-label="Site">${links.join("\n")}</nav>`;
}

export function template(html, values, layout) {
  const required = new Set(layout === "studio" ? ["title", "mode", "nav", "studioScript"] : ["title", "nav", "body"]);
  const text = layout === "studio" ? ["title", "mode"] : ["title", "description", "path"];
  const trusted = layout === "studio" ? ["nav", "studioScript"] : ["body", "nav", "toc"];
  if (/<script\b(?![^>]*\bsrc\s*=)|\son[a-z]+\s*=/i.test(html)) throw Error(`Inline script or handler: ${layout}`);
  const result = html.replace(/\{\{\{(\w+)\}\}\}|\{\{(\w+)\}\}|\{\{/g, (match, raw, escaped) => {
    const name = raw || escaped;
    if (!(raw ? trusted : text).includes(name) || !Object.hasOwn(values, name)) throw Error(`Invalid template slot ${match}`);
    required.delete(name);
    return raw ? values[name] : escape(values[name]);
  });
  if (required.size) throw Error(`Missing template slots: ${[...required].join(", ")}`);
  return result;
}

export function renderPages() {
  const nav = navManifest(read("site/content/nav.json"));
  const pages = new Map();
  const titles = {};
  for (const page of nav) {
    const source = `site/content/${page.source}`;
    const meta = frontmatter(read(source), page.path);
    const { body, toc } = article(meta.markdown, source, meta.reference, meta.reference && read(`doc/${meta.reference}`));
    const mode = page.layout === "studio" ? page.path.split("/")[1] : "";
    if (mode) titles[mode] = meta.title;
    const html = template(read(`site/templates/${page.layout}.html`), {
      title: meta.title, description: meta.description, path: page.path, mode,
      body, toc, nav: navigation(nav, page), studioScript: '<script type="module" src="/studio/boot.mjs"></script>',
    }, page.layout);
    pages.set(page.path, html);
  }
  return { pages, titles };
}
