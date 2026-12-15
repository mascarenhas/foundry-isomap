import { readFileSync, statSync } from "node:fs";
import { posix as path } from "node:path";
import { Marked } from "marked";
import { t } from "../public/assets/i18n-catalog.mjs";

export const SITE_ORIGIN = "https://foundry-isomap.mascarenhas.site";
const manifestUrl = "https://github.com/mascarenhas/foundry-isomap/releases/latest/download/module.json";

const references = new Map([
  ["map-format.md", "/docs/maps/"],
  ["tileset-format.md", "/docs/tilesets/"],
  ["spritesheet-format.md", "/docs/spritesheets/"],
  ["studio.md", "/docs/studio/"],
  ["mcp.md", "/docs/mcp/"],
]);

const baseLayouts = new Map([
  ["/", "home"],
  ["/editor/", "app"],
  ["/tokens/", "app"],
  ["/guide/", "page"],
  ["/install/", "page"],
  ["/gallery/", "gallery"],
  ["/samples/", "page"],
  ["/404.html", "404"],
  ["/docs/tuning/", "page"],
  ...Array.from(references.values(), url => [url, "page"]),
]);

const ptRoute = base => `/pt-br${base}`;

export const routeSpecs = new Map();
for (const [base, layout] of baseLayouts) {
  const pt = ptRoute(base);
  routeSpecs.set(base, { layout, lang: "en", base, enPath: base, ptPath: pt });
  routeSpecs.set(pt, { layout, lang: "pt-BR", base, enPath: base, ptPath: pt });
}

const groups = new Set(["main", "docs", "apps", "footer", "hidden"]);
const repo = "https://github.com/mascarenhas/foundry-isomap/blob/main/";
const read = file => readFileSync(file, "utf8");
const entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escape = text => text.replace(/[&<>"']/g, c => entities[c]);
const nonempty = value => typeof value === "string" && value.trim().length > 0;

const uiStrings = {
  en: {
    skipText: "Skip to content",
    menuText: "Menu",
    tocTitle: "On this page",
    gallerySectionsLabel: "Gallery sections",
    langLabel: "Language",
    eyebrow404: "404 · Uncharted Coordinate",
    homeTagline: "Isometric Maps & Editors for Foundry VTT V14. Zero uploads; runs locally in WebAssembly & WebGL2.",
    galleryTagline: "All screenshots captured in hardware WebGL2 on Foundry VTT V14.",
    shortTagline: "Isometric Maps & Editors for Foundry VTT V14.",
    eyebrowHome: "Foundry VTT V14 · WebGL2 & WebAssembly · Local-First Editors",
    heroHeading: "Isometric cartography with real light, sightlines, and depth.",
    ctaMap: "Launch Map Editor",
    ctaToken: "Open Token Editor",
    ctaInstall: "Install for Foundry V14",
    manifestLabel: "Foundry V14 Manifest URL",
    copyBtn: "Copy",
    heroCaption: "Sci-Fi Dungeon (v2, 76 × 54 HiDPI)",
    heroLink: "Inspect live in Map Editor →",
    heroAlt: "Full 76 by 54 Sci-Fi Dungeon isometric map rendered in WebGL2 with elevated catwalks, green pod-bay lasers, and dynamic lighting",
    showcaseLabel: "Featured capabilities",
    cards: [
      {
        href: "/editor/?sample=library",
        img: "/shots/01-gm-full-map.png",
        alt: "Gamemaster view of the Arcane Library isometric map with warm candlelight and soft shadows",
        title: "Linear Lighting & Soft Penumbras",
        body: "Disc-sampled shadows, flame flicker, and client Graphics Quality presets.",
        linkText: "Open Arcane Library →",
      },
      {
        href: "/docs/maps/",
        img: "/shots/55-scifi-catwalk.png",
        alt: "Three adventurers standing on an elevated steel catwalk above a flooded subterranean lake lit by a 2 by 2 token light",
        title: "Stacked Walk-Under Decks (v2)",
        body: "Up to four elevation bands per Level with vertical ladder links and Surface switching.",
        linkText: "Map Format →",
        cardHref: "/editor/?sample=scifi",
      },
      {
        href: "/gallery/",
        img: "/shots/10-cutaway-falloff.png",
        alt: "Distance-based wall cutaway fading near pillars around the selected Hero while keeping distant walls solid",
        title: "Wall Cutaway & Exact Silhouettes",
        body: "Distance-tapered foreground fade plus pixel-exact stencil silhouettes behind walls.",
        linkText: "Browse Gallery →",
      },
    ],
    footer: {
      home: [
        ["/install/", "Install"], ["/guide/", "User Guide"], ["/samples/", "CC0 Samples"],
        ["/docs/studio/", "Editors & CLI"], ["/docs/mcp/", "MCP Server"],
        ["/THIRD_PARTY_NOTICES.md", "Notices"], ["https://github.com/mascarenhas/foundry-isomap", "GitHub"],
      ],
      page: [
        ["/editor/", "Map Editor"], ["/tokens/", "Token Editor"], ["/install/", "Install"],
        ["/guide/", "User Guide"], ["/samples/", "CC0 Samples"],
        ["/THIRD_PARTY_NOTICES.md", "Notices"], ["https://github.com/mascarenhas/foundry-isomap", "GitHub"],
      ],
      gallery: [
        ["/editor/?sample=scifi", "Open Sci-Fi Dungeon"], ["/editor/?sample=library", "Open Arcane Library"],
        ["/samples/", "CC0 Samples"], ["/install/", "Install"],
        ["/THIRD_PARTY_NOTICES.md", "Notices"], ["https://github.com/mascarenhas/foundry-isomap", "GitHub"],
      ],
      404: [
        ["/", "Overview"], ["/editor/", "Map Editor"], ["/tokens/", "Token Editor"],
        ["/install/", "Install"], ["/THIRD_PARTY_NOTICES.md", "Notices"],
      ],
    },
  },
  "pt-BR": {
    skipText: "Ir para o conteúdo",
    menuText: "Menu",
    tocTitle: "Nesta página",
    gallerySectionsLabel: "Seções da galeria",
    langLabel: "Idioma",
    eyebrow404: "404 · Coordenada Desconhecida",
    homeTagline: "Mapas Isométricos e Editores para Foundry VTT V14. Sem envios ao servidor; roda localmente em WebAssembly e WebGL2.",
    galleryTagline: "Todas as capturas foram feitas em WebGL2 por hardware no Foundry VTT V14.",
    shortTagline: "Mapas Isométricos e Editores para Foundry VTT V14.",
    eyebrowHome: "Foundry VTT V14 · WebGL2 e WebAssembly · Editores Locais",
    heroHeading: "Cartografia isométrica com luz real, linhas de visão e profundidade.",
    ctaMap: "Abrir Editor de Mapas",
    ctaToken: "Abrir Editor de Tokens",
    ctaInstall: "Instalar no Foundry V14",
    manifestLabel: "URL do Manifesto (Foundry V14)",
    copyBtn: "Copiar",
    heroCaption: "Masmorra Sci-Fi (v2, 76 × 54 HiDPI)",
    heroLink: "Abrir ao vivo no Editor de Mapas →",
    heroAlt: "Mapa isométrico completo 76 por 54 da Masmorra Sci-Fi em WebGL2 com passarelas elevadas, lasers verdes e iluminação dinâmica",
    showcaseLabel: "Recursos em destaque",
    cards: [
      {
        href: "/pt-br/editor/?sample=library",
        img: "/shots/01-gm-full-map.png",
        alt: "Visão do mestre no mapa isométrico da Biblioteca Arcana com luz quente de velas e sombras suaves",
        title: "Iluminação Linear e Penumbras Suaves",
        body: "Sombras com amostragem em disco, cintilação de chamas e perfis de Qualidade Gráfica por cliente.",
        linkText: "Abrir Biblioteca Arcana →",
      },
      {
        href: "/pt-br/docs/maps/",
        img: "/shots/55-scifi-catwalk.png",
        alt: "Três aventureiros sobre uma passarela elevada acima de um lago subterrâneo iluminado por luz de token",
        title: "Níveis Empilhados e Passarelas (v2)",
        body: "Até quatro superfícies por Nível com conexões verticais de escada e alternância de Superfície.",
        linkText: "Formato de Mapa →",
        cardHref: "/pt-br/editor/?sample=scifi",
      },
      {
        href: "/pt-br/gallery/",
        img: "/shots/10-cutaway-falloff.png",
        alt: "Recorte de paredes por distância atenuando pilares perto do Herói enquanto mantém paredes distantes sólidas",
        title: "Recorte de Paredes e Silhuetas Exatas",
        body: "Transparência suave em primeiro plano e silhuetas exatas por estêncil atrás de paredes.",
        linkText: "Explorar Galeria →",
      },
    ],
    footer: {
      home: [
        ["/pt-br/install/", "Instalar"], ["/pt-br/guide/", "Guia de Uso"], ["/pt-br/samples/", "Amostras CC0"],
        ["/pt-br/docs/studio/", "Editores e CLI"], ["/pt-br/docs/mcp/", "Servidor MCP"],
        ["/THIRD_PARTY_NOTICES.md", "Avisos"], ["https://github.com/mascarenhas/foundry-isomap", "GitHub"],
      ],
      page: [
        ["/pt-br/editor/", "Editor de Mapas"], ["/pt-br/tokens/", "Editor de Tokens"], ["/pt-br/install/", "Instalar"],
        ["/pt-br/guide/", "Guia de Uso"], ["/pt-br/samples/", "Amostras CC0"],
        ["/THIRD_PARTY_NOTICES.md", "Avisos"], ["https://github.com/mascarenhas/foundry-isomap", "GitHub"],
      ],
      gallery: [
        ["/pt-br/editor/?sample=scifi", "Abrir Masmorra Sci-Fi"], ["/pt-br/editor/?sample=library", "Abrir Biblioteca Arcana"],
        ["/pt-br/samples/", "Amostras CC0"], ["/pt-br/install/", "Instalar"],
        ["/THIRD_PARTY_NOTICES.md", "Avisos"], ["https://github.com/mascarenhas/foundry-isomap", "GitHub"],
      ],
      404: [
        ["/pt-br/", "Início"], ["/pt-br/editor/", "Editor de Mapas"], ["/pt-br/tokens/", "Editor de Tokens"],
        ["/pt-br/install/", "Instalar"], ["/THIRD_PARTY_NOTICES.md", "Avisos"],
      ],
    },
  },
};

export function navManifest(json) {
  const nav = JSON.parse(json);
  const missing = new Set(routeSpecs.keys());
  if (!Array.isArray(nav)) throw Error("Expected a navigation array");
  for (const row of nav) {
    const spec = routeSpecs.get(row.path);
    const dir = spec?.lang === "pt-BR" ? "pt-br/" : "en/";
    if (!spec || !missing.delete(row.path) || row.layout !== spec.layout || row.lang !== spec.lang
        || !groups.has(row.group) || !nonempty(row.label) || !nonempty(row.source)
        || !/^(?:en|pt-br)\/[\w-]+\.md$/.test(row.source) || !row.source.startsWith(dir)) {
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
  const isPt = route.startsWith("/pt-br/");
  if (isPt) {
    if (reference !== undefined) throw Error(`Portuguese route must not inject English reference: ${route}`);
  } else {
    if (reference !== undefined && references.get(reference) !== route) throw Error(`Invalid reference on ${route}`);
    if (!reference && [...references.values()].includes(route)) throw Error(`Missing reference on ${route}`);
  }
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
  if (/^(?:module\/(?:tokens|maps)|examples\/scifi-dungeon\/(?:tokens|map)\/build)\/[\w-]+(?:\.isomap)?\.webp$/.test(target)) {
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

function alternates(route) {
  const spec = routeSpecs.get(route);
  return [
    `<link rel="canonical" href="${SITE_ORIGIN}${route}">`,
    `<link rel="alternate" hreflang="en" href="${SITE_ORIGIN}${spec.enPath}">`,
    `<link rel="alternate" hreflang="pt-BR" href="${SITE_ORIGIN}${spec.ptPath}">`,
    `<link rel="alternate" hreflang="x-default" href="${SITE_ORIGIN}${spec.enPath}">`,
  ].join("\n  ");
}

function navigation(nav, page) {
  const links = nav.filter(item => item.lang === page.lang && item.group !== "hidden").map(({ path: href, group, label }) => {
    const current = href === page.path ? ' aria-current="page"' : "";
    return `<a href="${href}" data-group="${group}"${current}>${escape(label)}</a>`;
  });
  return `<nav class="site-nav" aria-label="Site">${links.join("\n")}</nav>`;
}

function langSwitch(route) {
  const spec = routeSpecs.get(route);
  const ui = uiStrings[spec.lang];
  const enCurrent = spec.lang === "en" ? ' aria-current="true"' : "";
  const ptCurrent = spec.lang === "pt-BR" ? ' aria-current="true"' : "";
  return `<div class="lang-switch" role="group" aria-label="${escape(ui.langLabel)}">`
    + `<a class="lang-link" href="${spec.enPath}" hreflang="en" data-set-lang="en"${enCurrent}>EN</a>`
    + `<a class="lang-link" href="${spec.ptPath}" hreflang="pt-BR" data-set-lang="pt-BR"${ptCurrent}>PT-BR</a>`
    + `</div>`;
}

function footerLinks(lang, layout) {
  const list = uiStrings[lang].footer[layout] || uiStrings[lang].footer.page;
  return list.map(([href, label]) => `<a href="${href}">${escape(label)}</a>`).join("\n        ");
}

function homeHero(lang, description) {
  const ui = uiStrings[lang];
  const prefix = lang === "pt-BR" ? "/pt-br" : "";
  return `<section class="hero">
      <div class="container hero-grid">
        <div class="hero-copy">
          <p class="eyebrow">${escape(ui.eyebrowHome)}</p>
          <h1>${escape(ui.heroHeading)}</h1>
          <p class="hero-lead">${escape(description)}</p>
          <div class="hero-actions">
            <a class="btn btn-primary" href="${prefix}/editor/?sample=scifi">${escape(ui.ctaMap)}</a>
            <a class="btn btn-secondary" href="${prefix}/tokens/?sample=duster">${escape(ui.ctaToken)}</a>
            <a class="btn btn-ghost" href="${prefix}/install/">${escape(ui.ctaInstall)}</a>
          </div>
          <div class="manifest-box" aria-label="${escape(ui.manifestLabel)}">
            <span class="manifest-label">${escape(ui.manifestLabel)}</span>
            <div class="manifest-row">
              <code class="manifest-url">${manifestUrl}</code>
              <button type="button" class="copy-btn" data-copy="${manifestUrl}">${escape(ui.copyBtn)}</button>
            </div>
          </div>
        </div>
        <div class="hero-visual">
          <figure class="hero-frame">
            <img src="/shots/55-scifi-overview.png" alt="${escape(ui.heroAlt)}" width="1280" height="800">
            <figcaption>
              <span>${escape(ui.heroCaption)}</span>
              <a href="${prefix}/editor/?sample=scifi">${escape(ui.heroLink)}</a>
            </figcaption>
          </figure>
        </div>
      </div>
    </section>`;
}

function homeShowcase(lang) {
  const ui = uiStrings[lang];
  const cards = ui.cards.map(c => `<figure class="showcase-card">
            <a href="${c.cardHref || c.href}">
              <img src="${c.img}" alt="${escape(c.alt)}" loading="lazy">
            </a>
            <figcaption>
              <strong>${escape(c.title)}</strong>
              <span>${escape(c.body)} <a href="${c.href}">${escape(c.linkText)}</a></span>
            </figcaption>
          </figure>`).join("\n          ");
  return `<section class="showcase-strip" aria-label="${escape(ui.showcaseLabel)}">
      <div class="container">
        <div class="showcase-grid">
          ${cards}
        </div>
      </div>
    </section>`;
}

function viewportGuard(app, lang) {
  if (app !== "map") return "";
  const prefix = lang === "pt-BR" ? "/pt-br" : "";
  return `<section id="map-viewport-guard" class="map-viewport-guard" hidden aria-live="polite">
    <div class="map-viewport-guard-card">
      <h1 data-guard-title>${escape(t(lang, "map.guard.title"))}</h1>
      <p data-guard-body>${escape(t(lang, "map.guard.body"))}</p>
      <div class="map-viewport-guard-actions">
        <a class="btn btn-primary" data-guard-tokens href="${prefix}/tokens/">${escape(t(lang, "map.guard.open_tokens"))}</a>
        <a class="btn btn-secondary" data-guard-gallery href="${prefix}/gallery/">${escape(t(lang, "map.guard.open_gallery"))}</a>
      </div>
    </div>
  </section>`;
}

export function template(html, values, layout) {
  const required = new Set(layout === "app"
    ? ["lang", "title", "description", "alternates", "app", "guard", "appScript"]
    : ["lang", "title", "nav", "body"]);
  const text = layout === "app"
    ? ["lang", "title", "description", "app"]
    : ["lang", "title", "description", "path", "homeHref", "skipText", "menuText",
      "tocTitle", "gallerySectionsLabel", "eyebrow404", "footerTagline"];
  const trusted = layout === "app"
    ? ["alternates", "guard", "appScript"]
    : ["alternates", "body", "nav", "langSwitch", "toc", "hero", "showcase", "footerLinks"];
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
  const titles = { map: {}, token: {} };
  for (const page of nav) {
    const spec = routeSpecs.get(page.path);
    const ui = uiStrings[page.lang];
    const source = `site/content/${page.source}`;
    const meta = frontmatter(read(source), page.path);
    const { body, toc } = article(meta.markdown, source, meta.reference, meta.reference && read(`doc/${meta.reference}`));
    const app = page.layout === "app" ? (spec.base === "/editor/" ? "map" : "token") : "";
    if (app) titles[app][page.lang] = meta.title;
    const footerTagline = page.layout === "gallery" ? ui.galleryTagline
      : page.layout === "404" ? ui.shortTagline : ui.homeTagline;
    const html = template(read(`site/templates/${page.layout}.html`), {
      lang: page.lang,
      title: meta.title,
      description: meta.description,
      path: page.path,
      homeHref: page.lang === "pt-BR" ? "/pt-br/" : "/",
      skipText: ui.skipText,
      menuText: ui.menuText,
      tocTitle: ui.tocTitle,
      gallerySectionsLabel: ui.gallerySectionsLabel,
      eyebrow404: ui.eyebrow404,
      footerTagline,
      alternates: alternates(page.path),
      body,
      toc,
      nav: navigation(nav, page),
      langSwitch: langSwitch(page.path),
      hero: page.layout === "home" ? homeHero(page.lang, meta.description) : "",
      showcase: page.layout === "home" ? homeShowcase(page.lang) : "",
      footerLinks: footerLinks(page.lang, page.layout),
      app,
      guard: viewportGuard(app, page.lang),
      appScript: '<script type="module" src="/apps/boot.mjs"></script>',
    }, page.layout);
    pages.set(page.path, html);
  }
  return { pages, titles };
}
