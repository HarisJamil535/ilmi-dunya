// The admin frame is a fixed box. With "overflow: hidden" the browser can still scroll it when a hidden
// radio button (sr-only) gets focus, which pushed the whole admin (sidebar too) off screen: a blank page.
// "overflow: clip" cannot be scrolled at all, so the frame always stays in place.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("admin frame cannot be scrolled away by a focused hidden input", () => {
  const source = readFileSync(new URL("../src/admin/layout/AdminLayout.jsx", import.meta.url), "utf8");
  const root = source.match(/className="admin-theme-root[^"]*"/)?.[0] || "";
  assert.match(root, /\boverflow-clip\b/);
  assert.doesNotMatch(root, /\boverflow-hidden\b/);
});
