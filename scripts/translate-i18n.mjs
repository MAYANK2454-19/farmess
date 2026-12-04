// Translates the interface strings in src/i18n/catalog.json into the languages
// listed in src/i18n/languages.ts and writes public/i18n/<code>.json.
//
//   node scripts/translate-i18n.mjs            translate what is missing, all languages
//   node scripts/translate-i18n.mjs hi pa      only these languages
//   node scripts/translate-i18n.mjs --check    report coverage, translate nothing
//
// It uses the Gemini API with GEMINI_API_KEY from .env.local. The key is used
// only by this script on a developer's machine: it is not needed by the
// running app and must not be added to Vercel. Translations are machine-made
// and should be read by a speaker of each language before they are relied on.
//
// Safe to stop and run again: finished batches are saved as they complete, and
// only strings without a translation are sent.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";

const CATALOG = "src/i18n/catalog.json";
const LANGUAGES_FILE = "src/i18n/languages.ts";
const OUT_DIR = "public/i18n";
const VERSIONS = "src/i18n/versions.json";
const BATCH = 120;
const CONCURRENCY = 2;
// Tried in order; the next one is used when a model is busy, rate-limited or
// retired. "low" keeps the model from spending a long time reasoning about
// what is a simple translation task.
const MODELS = [
  { name: "gemini-3.5-flash", thinking: { thinkingLevel: "low" } },
  { name: "gemini-3.5-flash-lite", thinking: null },
  { name: "gemini-flash-lite-latest", thinking: null },
];
const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models";

const args = process.argv.slice(2);
const checkOnly = args.includes("--check");
const wanted = args.filter((arg) => !arg.startsWith("--"));

function readKey() {
  if (process.env.GEMINI_API_KEY?.trim()) return process.env.GEMINI_API_KEY.trim();
  try {
    const env = readFileSync(".env.local", "utf8").replace(/^\uFEFF/, "");
    return env.match(/^GEMINI_API_KEY\s*=\s*"?([^"\r\n]*)"?/m)?.[1]?.trim() ?? "";
  } catch {
    return "";
  }
}

function readLanguages() {
  const source = readFileSync(LANGUAGES_FILE, "utf8");
  const list = [];
  for (const match of source.matchAll(
    /\{ code: "([a-z]{2,3})", name: "([^"]+)", native: "([^"]+)", script: "([^"]+)"/g,
  )) {
    if (match[1] !== "en")
      list.push({ code: match[1], name: match[2], native: match[3], script: match[4] });
  }
  return list;
}

const placeholders = (text) =>
  [...text.matchAll(/\{\d+\}/g)]
    .map((m) => m[0])
    .sort()
    .join(",");
/** Unicode script of each language's writing, as named in src/i18n/languages.ts. */
const SCRIPT_OF = {
  Devanagari: "Devanagari",
  Gurmukhi: "Gurmukhi",
  "Perso-Arabic (Nastaliq)": "Arabic",
  "Perso-Arabic": "Arabic",
  Bengali: "Bengali",
  "Bengali-Assamese": "Bengali",
  Gujarati: "Gujarati",
  Tamil: "Tamil",
  Telugu: "Telugu",
  Kannada: "Kannada",
  Malayalam: "Malayalam",
  Odia: "Oriya",
};
const RTL_SCRIPT = /Arabic/;
/** Names that are right to leave exactly as they are, so a string made only of these may come back unchanged. */
const UNCHANGED = new Set(
  (
    "farmess agmarknet data gov in open meteo openstreetmap heigit openrouteservice ogd india post " +
    "pin gps api csv json http https iso id km kg mm ok url sms otp"
  ).split(" "),
);

const latinWords = (text) =>
  (text.replace(/\{\d+\}/g, " ").match(/[A-Za-z]+/g) ?? []).map((word) => word.toLowerCase());

/** The en dash and the em dash, as a character class. Built from their codes so this file holds neither. */
const LONG_DASH = `[${String.fromCharCode(0x2013, 0x2014)}]`;
const HAS_LONG_DASH = new RegExp(LONG_DASH);

/**
 * Decides whether a translation can be shown. The model sometimes answers in
 * another language altogether (Gujarati has come back in Georgian, Telugu in
 * Hebrew), writes the language in Roman letters, hands the English back
 * unchanged or garbles a word. None of that is kept: the string is asked for
 * again on the next run, and until then the page shows the English.
 */
function usableFor(language) {
  const own = SCRIPT_OF[language.script];
  const foreign = own ? new RegExp(`(?![\\p{Script=${own}}\\p{Script=Latin}])\\p{L}`, "u") : null;
  const ownLetter = own ? new RegExp(`\\p{Script=${own}}`, "u") : null;
  return (source, translation) => {
    if (typeof translation !== "string" || translation.trim() === "") return false;
    if (placeholders(source) !== placeholders(translation)) return false;
    if (HAS_LONG_DASH.test(translation)) return false;
    if (foreign && foreign.test(translation)) return false;
    const english = latinWords(source);
    if (translation.trim() === source.trim()) return english.every((word) => UNCHANGED.has(word));
    if (ownLetter) {
      // Roman letters are right only where they repeat a word of the English text (a name,
      // an abbreviation). Anything else is the language written in Roman script
      // ("Koi vi zila"), a garbled word ("Notificatiions") or a stray fragment inside a
      // word ("स्टeward").
      // A word the English writes with a capital may be a name ("Vercel", "HTTP"); one it
      // writes in lower case ("mandi", "quintal") has a word in every language.
      const names = new Set(
        (source.match(/[A-Za-z]+/g) ?? [])
          .filter((word) => /[A-Z]/.test(word))
          .map((word) => word.toLowerCase()),
      );
      // Gaps, web addresses and identifiers (farmess.vercel.app, mark_all_read) are not words.
      const text = translation
        .replace(/\{\d+\}/g, (gap) => " ".repeat(gap.length))
        .replace(/[\w-]+(?:\.[\w-]+)+\S*|\w*_\w*/g, (token) => " ".repeat(token.length));
      for (const match of text.matchAll(/[A-Za-z]+/g)) {
        const word = match[0].toLowerCase();
        if (names.has(word) || UNCHANGED.has(word)) continue;
        if (word.length > 1) return false;
        // A lone letter is fine on its own ("A" grade, "q"), not stuck to a word.
        const before = text[match.index - 1] ?? " ";
        const after = text[match.index + 1] ?? " ";
        if (ownLetter.test(before) || ownLetter.test(after)) return false;
      }
    }
    return true;
  };
}

/**
 * Small repairs made to every translation before it is checked: no long
 * dashes, and no English word repeated in brackets after its translation
 * ("कुल बिक्री मूल्य (Gross sale value)") unless the English has the brackets too.
 */
function tidy(source, translation, language) {
  if (typeof translation !== "string") return translation;
  const comma = RTL_SCRIPT.test(SCRIPT_OF[language.script] ?? "") ? "، " : ", ";
  const bracketed = new Set(
    (source.match(/\([^()]*\)/g) ?? []).map((group) => group.toLowerCase().replace(/\s+/g, "")),
  );
  const withoutGloss = translation.replace(/\s*\([A-Za-z][A-Za-z\s,./'-]*\)/g, (group) =>
    bracketed.has(group.trim().toLowerCase().replace(/\s+/g, "")) ||
    // A name in brackets ("(AGMARKNET)") is information, not a repeated word.
    latinWords(group).some((word) => UNCHANGED.has(word))
      ? group
      : "",
  );
  // Removing the brackets must not leave only the English behind ("Edge").
  const kept = /[^\sA-Za-z\d\p{P}]/u.test(withoutGloss) ? withoutGloss : translation;
  return kept
    .replace(new RegExp(`(\\d)\\s*${LONG_DASH}\\s*(\\d)`, "g"), "$1-$2")
    .replace(new RegExp(`\\}\\s*${LONG_DASH}\\s*\\{`, "g"), "} - {")
    .replace(new RegExp(`\\s*${LONG_DASH}\\s*`, "g"), comma)
    .trim();
}

function loadDictionary(code) {
  const file = `${OUT_DIR}/${code}.json`;
  if (!existsSync(file)) return { strings: {}, templates: {} };
  try {
    const data = JSON.parse(readFileSync(file, "utf8"));
    return { strings: data.strings ?? {}, templates: data.templates ?? {} };
  } catch {
    return { strings: {}, templates: {} };
  }
}

/**
 * On Windows a file that something else is reading for a moment (the dev
 * server watching public/, a virus scanner) cannot be opened for writing. The
 * write is tried again a few times rather than ending the whole language.
 */
function writeFileWhenFree(file, text) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      writeFileSync(file, text);
      return;
    } catch (error) {
      if (attempt >= 6) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250 * (attempt + 1));
    }
  }
}

function saveDictionary(language, dictionary, catalog) {
  const usable = usableFor(language);
  // Keep only current catalog entries, in catalog order, so the files stay tidy.
  const strings = {};
  for (const source of catalog.strings) {
    const value = tidy(source, dictionary.strings[source], language);
    if (usable(source, value)) strings[source] = value;
  }
  const templates = {};
  for (const source of catalog.templates) {
    const value = tidy(source, dictionary.templates[source], language);
    if (usable(source, value)) templates[source] = value;
  }
  mkdirSync(OUT_DIR, { recursive: true });
  writeFileWhenFree(
    `${OUT_DIR}/${language.code}.json`,
    JSON.stringify(
      {
        language: language.code,
        name: language.name,
        note: "Machine translation (Gemini) of the Farmess interface. Not yet reviewed by a speaker.",
        strings,
        templates,
      },
      null,
      1,
    ) + "\n",
  );
  return Object.keys(strings).length + Object.keys(templates).length;
}

function instruction(language) {
  return [
    `You translate the user interface of Farmess, a web app that helps small farmers in India compare mandi (market) prices, sell produce to buyers and book transport or storage.`,
    `Translate each English string into ${language.name} written in the ${language.script} script.`,
    `Rules:`,
    `- Use simple, everyday words a farmer with basic schooling understands. Prefer common spoken terms over formal or Sanskritised ones.`,
    `- Keep it short: many strings are buttons, labels and table headings.`,
    `- Keep placeholders such as {0}, {1} exactly as they are; they stand for names or numbers. Put them where the sentence needs them.`,
    `- Keep numbers, the rupee sign, units like km, and the names Farmess, AGMARKNET, data.gov.in, Open-Meteo, OpenStreetMap, HeiGIT, PIN, GPS, API and CSV unchanged.`,
    `- Translate crop names with the name farmers commonly use; if there is no common name, write the English name in the ${language.script} script.`,
    `- Keep punctuation, ellipses, arrows and emoji. Do not add explanations or quotation marks.`,
    `- Write ${language.name} only in the ${language.script} script. Never write ${language.name} words in Roman (English) letters, and never answer in any other language.`,
    `- Do not repeat the English word in brackets after its translation.`,
    `- Keep every word of meaning. Do not drop qualifiers such as "illustrative", "reported", "estimated", "approximate" or "not verified": they tell the farmer what kind of number it is.`,
    `- Do not use long dashes. Use a comma, a colon or a full stop instead.`,
    `- A lone word such as "pending", "accepted" or "quintal" is a status or unit shown in a list: translate it as such.`,
    `Return only a JSON array of strings: one translation per input string, same order, same count.`,
  ].join("\n");
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function callGemini(key, language, batch, state) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const model = MODELS[state.model % MODELS.length];
    const body = {
      systemInstruction: { parts: [{ text: instruction(language) }] },
      contents: [{ role: "user", parts: [{ text: JSON.stringify(batch) }] }],
      generationConfig: {
        temperature: 0.2,
        responseMimeType: "application/json",
        responseSchema: { type: "ARRAY", items: { type: "STRING" } },
        ...(model.thinking ? { thinkingConfig: model.thinking } : {}),
      },
    };
    let response;
    try {
      response = await fetch(`${ENDPOINT}/${model.name}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(120_000),
      });
    } catch {
      // No answer in two minutes: this model is stuck, use the next one.
      state.model += 1;
      await sleep(2_000);
      continue;
    }
    if (response.status === 429 || response.status === 503 || response.status === 500) {
      // Rate limit or busy: wait, and if it keeps happening try the next model.
      if (attempt >= 1) state.model += 1;
      await sleep(Math.min(45_000, 6_000 * (attempt + 1)));
      continue;
    }
    if (response.status === 404 || response.status === 400) {
      const detail = await response.text().catch(() => "");
      if (response.status === 404 || /model/i.test(detail)) {
        state.model += 1;
        continue;
      }
      throw new Error(`Gemini refused the request (HTTP ${response.status}).`);
    }
    if (!response.ok) throw new Error(`Gemini returned HTTP ${response.status}.`);
    const payload = await response.json().catch(() => null);
    const text =
      payload?.candidates?.[0]?.content?.parts?.map((part) => part.text ?? "").join("") ?? "";
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) return parsed;
    } catch {
      // Fall through and retry: the model sometimes returns a truncated array.
    }
    await sleep(2_000);
  }
  return null;
}

async function translateLanguage(key, language, catalog) {
  const usable = usableFor(language);
  const dictionary = loadDictionary(language.code);
  const pending = [
    ...catalog.strings
      .filter((s) => !usable(s, tidy(s, dictionary.strings[s], language)))
      .map((s) => ({ kind: "strings", source: s })),
    ...catalog.templates
      .filter((s) => !usable(s, tidy(s, dictionary.templates[s], language)))
      .map((s) => ({ kind: "templates", source: s })),
  ];
  const total = catalog.strings.length + catalog.templates.length;
  if (checkOnly || pending.length === 0) {
    const done = saveDictionary(language, dictionary, catalog);
    console.log(`${language.code.padEnd(4)} ${language.name.padEnd(10)} ${done}/${total}`);
    return;
  }

  const batches = [];
  for (let i = 0; i < pending.length; i += BATCH) batches.push(pending.slice(i, i + BATCH));
  const state = { model: 0 };
  let next = 0;
  let failed = 0;

  async function worker() {
    while (next < batches.length) {
      const batch = batches[next];
      next += 1;
      const result = await callGemini(
        key,
        language,
        batch.map((item) => item.source),
        state,
      );
      if (!result || result.length !== batch.length) {
        failed += batch.length;
        continue;
      }
      batch.forEach((item, i) => {
        const value = tidy(item.source, result[i], language);
        if (usable(item.source, value)) dictionary[item.kind][item.source] = value;
        else failed += 1;
      });
      saveDictionary(language, dictionary, catalog);
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, batches.length) }, worker));
  const done = saveDictionary(language, dictionary, catalog);
  console.log(
    `${language.code.padEnd(4)} ${language.name.padEnd(10)} ${done}/${total}` +
      (failed ? `  (${failed} not translated this run; run again to retry)` : ""),
  );
}

/** A short fingerprint of each dictionary, used in its address so browsers reload it when it changes. */
function writeVersions() {
  const versions = {};
  for (const language of readLanguages()) {
    const file = `${OUT_DIR}/${language.code}.json`;
    if (!existsSync(file)) continue;
    // Line endings differ between machines; the fingerprint must not.
    const content = readFileSync(file, "utf8").replace(/\r\n/g, "\n");
    versions[language.code] = createHash("sha1").update(content).digest("hex").slice(0, 10);
  }
  writeFileSync(VERSIONS, JSON.stringify(versions, null, 2) + "\n");
}

const catalog = JSON.parse(readFileSync(CATALOG, "utf8"));
const languages = readLanguages().filter(
  (language) => wanted.length === 0 || wanted.includes(language.code),
);
if (languages.length === 0) {
  console.error("No matching languages.");
  process.exit(1);
}
const key = readKey();
if (!key && !checkOnly) {
  console.error("GEMINI_API_KEY is not set. Add it to .env.local (it is not needed on Vercel).");
  process.exit(1);
}
console.log(`catalog: ${catalog.strings.length} strings, ${catalog.templates.length} templates`);
for (const language of languages) {
  try {
    await translateLanguage(key, language, catalog);
  } catch (error) {
    console.log(
      `${language.code.padEnd(4)} stopped: ${error instanceof Error ? error.message : "unknown error"}`,
    );
  }
}
writeVersions();
