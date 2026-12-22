// Page strings: every key in EN and NL with the same placeholders and plural shape, no unused keys,
// and no new hard-coded English text in the templates (tests/i18n-allowlist.json lists the legacy fragments and may only shrink).
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { checkApp } from "../../../shared/js/i18n-check.mjs";
import { STRINGS } from "../js/i18n-strings.mjs";

// Keys that only exist as text the DOM pass swaps (labels composed from parts, texts mixed with other elements, labels of shared dialogs, model labels): each is listed here on purpose.
const DOM_ONLY = ["yourOrder","keyboardShortcuts","addFromYourLists","clickOrPress","onATask","overdue","someday","sort2"];
const at = (p) => fileURLToPath(new URL(p, import.meta.url));
test("EN and NL dictionaries agree, no unused keys, no new hard-coded English", () => {
  const problems = checkApp({ strings: STRINGS, dir: at("../js"), allowlistFile: at("./i18n-allowlist.json"), domOnlyKeys: DOM_ONLY });
  assert.deepEqual(problems, []);
});
