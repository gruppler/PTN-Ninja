// Unit tests for the inline Markdown notes and What's New show. Run: yarn test:unit
import { test } from "node:test";
import assert from "node:assert/strict";

import inlineMarkdown from "../../src/utils/inlineMarkdown.js";

test("code, bold and italic show as such, and HTML is escaped", () => {
  assert.equal(
    inlineMarkdown("`board3D` is **on** by *default* <b>"),
    "<code>board3D</code> is <strong>on</strong> by <em>default</em> &lt;b&gt;"
  );
});

test("a link is a link by default", () => {
  assert.equal(
    inlineMarkdown("[docs](https://example.com)"),
    '<a href="https://example.com" target="_blank" rel="noopener">docs</a>'
  );
});

test("with links off, a link stays as written", () => {
  assert.equal(
    inlineMarkdown("See [docs](https://example.com).", { links: false }),
    "See [docs](https://example.com)."
  );
});
