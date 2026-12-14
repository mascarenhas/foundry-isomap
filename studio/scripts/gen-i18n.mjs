// Generates studio/src/studio/i18n_data.titan and site/public/assets/i18n-catalog.mjs
// from studio/i18n/catalog.json. Run with --check in CI/Makefile.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const SOURCE = "studio/i18n/catalog.json";
const TITAN_OUT = "studio/src/studio/i18n_data.titan";
const JS_OUT = "site/public/assets/i18n-catalog.mjs";

// Printable ASCII + Portuguese Latin-1 diacritics + verified CUI typography only.
const ALLOWED_CUI = /^[\x20-\x7e\u00a0-\u00ff\u2013\u2014\u2018\u2019\u201c\u201d\u2022\u2026\u2190-\u2194]*$/;

function paramsOf(text) {
  return [...text.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map(m => m[1]).sort();
}

function validateText(key, lang, text) {
  if (typeof text !== "string" || text.length === 0) throw Error(`${key}.${lang}: expected non-empty string`);
  if (!ALLOWED_CUI.test(text)) throw Error(`${key}.${lang}: contains unverified/blank-in-CUI Unicode character: ${text}`);
}

function validate(catalog) {
  if (!Array.isArray(catalog.locales) || catalog.locales.join(",") !== "en,pt-BR") {
    throw Error("catalog.locales must be [\"en\", \"pt-BR\"]");
  }
  const stringKeys = Object.keys(catalog.strings ?? {}).sort();
  const pluralKeys = Object.keys(catalog.plurals ?? {}).sort();
  if (stringKeys.length === 0 || pluralKeys.length === 0) throw Error("Empty strings or plurals catalog");

  for (const key of stringKeys) {
    if (!/^[a-z0-9._-]+$/.test(key)) throw Error(`Invalid catalog key: ${key}`);
    const row = catalog.strings[key];
    validateText(key, "en", row?.en);
    validateText(key, "pt-BR", row?.["pt-BR"]);
    if (paramsOf(row.en).join(",") !== paramsOf(row["pt-BR"]).join(",")) {
      throw Error(`Placeholder mismatch on ${key}: en=${paramsOf(row.en)} vs pt-BR=${paramsOf(row["pt-BR"])}`);
    }
  }

  for (const key of pluralKeys) {
    if (!/^[a-z0-9._-]+$/.test(key)) throw Error(`Invalid plural key: ${key}`);
    const row = catalog.plurals[key];
    for (const lang of ["en", "pt-BR"]) {
      const forms = row?.[lang];
      for (const form of ["zero", "one", "other"]) validateText(`${key}.${form}`, lang, forms?.[form]);
    }
    for (const form of ["zero", "one", "other"]) {
      const a = paramsOf(row.en[form]).join(",");
      const b = paramsOf(row["pt-BR"][form]).join(",");
      if (a !== b) throw Error(`Plural placeholder mismatch on ${key}.${form}: en=${a} vs pt-BR=${b}`);
    }
  }
  return { stringKeys, pluralKeys };
}

function titanString(s) {
  return '"' + s
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\n/g, "\\n")
    .replace(/\r/g, "\\r")
    .replace(/\t/g, "\\t") + '"';
}

function renderTitanMap(name, entries) {
  const lines = [`const ${name}: {string: string} = {`];
  for (let i = 0; i < entries.length; ++i) {
    const [k, v] = entries[i];
    const comma = i + 1 < entries.length ? "," : "";
    lines.push(`  [${titanString(k)}] = ${titanString(v)}${comma}`);
  }
  lines.push("}");
  return lines.join("\n");
}

function renderTitan(catalog, stringKeys, pluralKeys) {
  const header = [
    "--- Generated from studio/i18n/catalog.json by studio/scripts/gen-i18n.mjs.",
    "-- Do not edit by hand; run `make studio-gen` instead.",
    "",
  ].join("\n");
  const blocks = [
    renderTitanMap("EN", stringKeys.map(k => [k, catalog.strings[k].en])),
    renderTitanMap("PT", stringKeys.map(k => [k, catalog.strings[k]["pt-BR"]])),
    renderTitanMap("EN_ZERO", pluralKeys.map(k => [k, catalog.plurals[k].en.zero])),
    renderTitanMap("EN_ONE", pluralKeys.map(k => [k, catalog.plurals[k].en.one])),
    renderTitanMap("EN_OTHER", pluralKeys.map(k => [k, catalog.plurals[k].en.other])),
    renderTitanMap("PT_ZERO", pluralKeys.map(k => [k, catalog.plurals[k]["pt-BR"].zero])),
    renderTitanMap("PT_ONE", pluralKeys.map(k => [k, catalog.plurals[k]["pt-BR"].one])),
    renderTitanMap("PT_OTHER", pluralKeys.map(k => [k, catalog.plurals[k]["pt-BR"].other])),
  ];
  return header + blocks.join("\n\n") + "\n";
}

function renderJs(catalog, stringKeys, pluralKeys) {
  const strings = { en: {}, "pt-BR": {} };
  for (const k of stringKeys) {
    strings.en[k] = catalog.strings[k].en;
    strings["pt-BR"][k] = catalog.strings[k]["pt-BR"];
  }
  const plurals = { en: {}, "pt-BR": {} };
  for (const k of pluralKeys) {
    plurals.en[k] = catalog.plurals[k].en;
    plurals["pt-BR"][k] = catalog.plurals[k]["pt-BR"];
  }
  return [
    "// Generated from studio/i18n/catalog.json by studio/scripts/gen-i18n.mjs.",
    "// Do not edit by hand; run `make studio-gen` instead.",
    `export const STRINGS = Object.freeze(${JSON.stringify(strings, null, 2)});`,
    `export const PLURALS = Object.freeze(${JSON.stringify(plurals, null, 2)});`,
    "",
    "export function normalizeLang(value) {",
    '  if (typeof value === "string" && value.trim().toLowerCase().startsWith("pt")) return "pt-BR";',
    '  return "en";',
    "}",
    "",
    "function interpolate(template, params) {",
    "  if (!params) return template;",
    '  return template.replace(/\\{([a-zA-Z0-9_]+)\\}/g, (match, name) => Object.hasOwn(params, name) ? String(params[name]) : match);',
    "}",
    "",
    "export function t(lang, key, params) {",
    "  const code = normalizeLang(lang);",
    "  const template = STRINGS[code]?.[key] ?? STRINGS.en[key] ?? key;",
    "  return interpolate(template, params);",
    "}",
    "",
    "export function plural(lang, key, n, params) {",
    "  const code = normalizeLang(lang);",
    "  const forms = PLURALS[code]?.[key] ?? PLURALS.en[key];",
    "  if (!forms) return key;",
    "  const form = n === 0 ? forms.zero : (code === \"pt-BR\" ? (n >= 0 && n < 2 ? forms.one : forms.other) : (n === 1 ? forms.one : forms.other));",
    "  return interpolate(form, { ...params, n });",
    "}",
    "",
  ].join("\n");
}

function writeOrCheck(file, expected, check) {
  if (check) {
    let actual = "";
    try { actual = readFileSync(file, "utf8"); } catch { throw Error(`Missing generated i18n file: ${file} (run make studio-gen)`); }
    if (actual !== expected) throw Error(`Stale generated i18n file: ${file} (run make studio-gen)`);
    return;
  }
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, expected, "utf8");
}

const check = process.argv.includes("--check");
const catalog = JSON.parse(readFileSync(SOURCE, "utf8"));
const { stringKeys, pluralKeys } = validate(catalog);
writeOrCheck(TITAN_OUT, renderTitan(catalog, stringKeys, pluralKeys), check);
writeOrCheck(JS_OUT, renderJs(catalog, stringKeys, pluralKeys), check);
