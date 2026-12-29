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
    remember: () => past.push(new Map(live)),
    draft,
    apply,
    remove,
    undo,
  };

  // While the AI is still writing: show the rules that are finished so far.
  function draft(name, css) {
    if (!live.has(name)) sheetFor(name).replaceSync(finishedRules(css));
  }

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
  function finishedRules(css) {
    let depth = 0;
    let end = 0;
    for (const { 0: found, index } of css.matchAll(/\/\*[\s\S]*?(\*\/|$)|"[^"]*("|$)|'[^']*('|$)|[{}]/g)) {
      if (found === "{") depth++;
      if (found === "}" && --depth === 0) end = index + 1;
    }
    return css.slice(0, end);
  }

  // Parts like ":hover" aren't true right now, so leave them out when checking.
  function touchesSomething(sheet) {
    const selectors = listRules(sheet).map((rule) => rule.selectorText.replace(/::?[a-z-]+(\([^()]*\))?/gi, "") || "*");
    return selectors.some((selector) => studio.findAll(selector).length > 0);
  }

  function listRules({ cssRules }) {
    return [...cssRules].flatMap((rule) => (rule.selectorText ? [rule] : rule.cssRules && !(rule instanceof CSSKeyframesRule) ? listRules(rule) : []));
  }
})();
