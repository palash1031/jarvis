// The changes: puts what the AI designed onto the live page, and can take it back.
// Every change has a name, so "make it slower" replaces the old version instead of piling up.
(() => {
  const studio = globalThis.jarvis;
  if (studio.changes) return; // already set up on this page

  const live = new Map(); // name -> { css, js }
  const sheets = new Map(); // name -> its stylesheet
  const past = []; // what was live before each of your requests, for undo

  studio.changes = {
    names: () => [...live.keys()],
    list: () => [...live].map(([name, change]) => ({ name, ...change })), // for sharing, oldest first
    selectorsIn,
    isOurs: (sheet) => [...sheets.values()].includes(sheet),
    fades,
    remember: () => past.push(new Map(live)),
    draft,
    dropDraft,
    apply,
    remove,
    undo,
  };

  // While the AI is still writing: show the rules that are finished so far.
  // If it's adjusting an earlier change, they go on top of the old version until the new one is complete.
  function draft(name, css) {
    sheetFor(name).replaceSync(cssOf(name) + finishedRules(css));
  }

  // The AI never finished, so go back to how it was.
  function dropDraft(name) {
    sheets.get(name)?.replaceSync(cssOf(name));
  }

  const cssOf = (name) => live.get(name)?.css ?? "";

  // The whole change has arrived. Returns what went wrong, or nothing if it worked.
  async function apply(name, { css, js }) {
    const before = live.get(name);
    live.set(name, { css, js });
    const sheet = sheetFor(name);
    sheet.replaceSync(css);
    if (js || before?.js) {
      const { problem, needsSetup, error } = await chrome.runtime.sendMessage({ job: "runCode", name, code: js });
      if (needsSetup) return { needsSetup };
      if (problem ?? error) return { problem: `The js in "${name}" failed: ${problem ?? error}` };
    }
    if (css.trim() && !js && !touchesSomething(sheet)) return { problem: `No element on the page matches any selector in "${name}".` };
  }

  async function remove(name) {
    const { js } = live.get(name) ?? {};
    live.delete(name);
    sheets.get(name)?.replaceSync("");
    if (js) await chrome.runtime.sendMessage({ job: "runCode", name, code: "" });
  }

  async function undo() {
    const before = past.pop();
    if (!before) return false;
    for (const name of [...live.keys()]) if (!before.has(name)) await remove(name);
    for (const [name, change] of before) if (live.get(name) !== change) await apply(name, change);
    return true;
  }

  // ---------- Stylesheets ----------

  // Each change gets its own stylesheet, worn by the page and by every private area inside it.
  function sheetFor(name) {
    if (!sheets.has(name)) sheets.set(name, new CSSStyleSheet());
    const sheet = sheets.get(name);
    for (const root of [document, ...studio.shadowRoots]) {
      if (!root.adoptedStyleSheets.includes(sheet)) root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
    }
    return sheet;
  }

  // Cut unfinished CSS after its last complete rule, by counting { and }.
  // Named colors like --bg don't wait for the whole rule, so a new theme rolls in while it's being written.
  function finishedRules(css) {
    let depth = 0;
    let finished = "";
    let pieceStart = 0;
    for (const { 0: found, index } of css.matchAll(/\/\*[\s\S]*?(\*\/|$)|"[^"]*("|$)|'[^']*('|$)|[{};]/g)) {
      const piece = css.slice(pieceStart, index).trim();
      pieceStart = index + found.length;
      if (found === "{") depth++;
      if (found === "}" && --depth === 0) finished = css.slice(0, pieceStart);
      if (found === ";" && depth === 1 && piece.startsWith("--")) finished = css.slice(0, pieceStart) + "}";
    }
    return finished;
  }

  function touchesSomething(sheet) {
    return selectorsOf(sheet).some((selector) => studio.findAll(selector).length > 0);
  }

  // Parts like ":hover" aren't true right now, so leave them out when checking.
  function selectorsOf(sheet) {
    const all = listRules(sheet).map((rule) => rule.selectorText.replace(/(?<!\\)::?(?!root)[a-z-]+(\([^()]*\))?/gi, "")).join(",");
    return [...new Set(all.split(/,(?![^[(]*[\])])/).map((selector) => selector.trim() || "*"))]; // "h1, h2" is two of them
  }

  // Whether a change decides how see-through this element is.
  function fades(element) {
    const rules = [...sheets.values()].flatMap(listRules).filter(({ style }) => style.opacity || style.animationName);
    return rules.some(({ selectorText }) => element.matches(selectorText));
  }

  // Everything on the page that a change points at, in its CSS and in its JavaScript.
  function selectorsIn(name) {
    const { js } = live.get(name);
    const lookups = js.matchAll(/(?:querySelector(?:All)?|closest|matches)\(\s*(["'`])(.*?)\1/g);
    return [...new Set([...selectorsOf(sheetFor(name)), ...Array.from(lookups, ([, , selector]) => selector)])];
  }

  function listRules({ cssRules }) {
    return [...cssRules].flatMap((rule) => (rule.selectorText ? [rule] : rule.cssRules && !(rule instanceof CSSKeyframesRule) ? listRules(rule) : []));
  }
})();
