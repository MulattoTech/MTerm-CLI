import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";

const [baseline, candidate] = process.argv.slice(2);
assert.ok(baseline && candidate, "provide two installed package roots");
const manifest = (root) => JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const manifests = [manifest(baseline), manifest(candidate)];
const hash = (root, path) =>
  createHash("sha256").update(readFileSync(join(root, path))).digest("hex");
const modulePath = "dist/utils/lineEndingHandler.js";

test("installed versions and Node floor", () => {
  assert.deepEqual(manifests.map((m) => m.version), ["0.3.1", "0.3.9"]);
  assert.equal(manifests[0].engines.node, manifests[1].engines.node);
});
test("pure line-ending module is byte-identical", () => {
  assert.equal(hash(baseline, modulePath), hash(candidate, modulePath));
});
const utilities = ["rename.js", "atomic-write.js", "unsupportedParams.js",
  "withTimeout.js", "fuzzySearchLogger.js", "ripgrep-resolver.js",
  "lazy-package.js", "terminal-timestamps.js"];
test("eight other common utilities are byte-identical (not behavioral qualification)", () => {
  for (const name of utilities) {
    const path = "dist/utils/" + name;
    assert.equal(hash(baseline, path), hash(candidate, path), name);
  }
});
for (const [index, root] of [baseline, candidate].entries()) {
  const label = manifests[index].version;
  // Only import the specifically reviewed pure module; never start a server.
  const m = await import(pathToFileURL(join(root, modulePath)).href);
  test(label + " detects LF, CRLF, CR and platform default", () => {
    assert.equal(m.detectLineEnding("a\nb"), "\n");
    assert.equal(m.detectLineEnding("a\r\nb"), "\r\n");
    assert.equal(m.detectLineEnding("a\rb"), "\r");
    assert.equal(m.detectLineEnding(""), process.platform === "win32" ? "\r\n" : "\n");
  });
  test(label + " normalizes mixed endings without changing text", () => {
    for (const newline of ["\n", "\r\n", "\r"]) {
      assert.equal(m.normalizeLineEndings("α\r\nβ\rγ\n", newline),
        ["α", "β", "γ", ""].join(newline));
    }
  });
  test(label + " reports mixed endings and predominant style", () => {
    assert.deepEqual(m.analyzeLineEndings("a\r\nb\r\nc\n"),
      { style: "\r\n", count: 3, hasMixed: true });
    assert.deepEqual(m.analyzeLineEndings("a\nb\n"),
      { style: "\n", count: 2, hasMixed: false });
  });
}
const [older, newer] = manifests.map((m) => new Set(Object.keys(m.dependencies ?? {})));
const files = (root) => readdirSync(join(root, "dist/utils")).filter((n) => n.endsWith(".js"));
const a = files(baseline), b = files(candidate);
console.log(JSON.stringify({
  node: process.version,
  versions: manifests.map((m) => m.version),
  addedDependencies: [...newer].filter((n) => !older.has(n)).sort(),
  removedDependencies: [...older].filter((n) => !newer.has(n)).sort(),
  sharedUtilityCount: a.filter((n) => b.includes(n)).length,
  changedSharedUtilityCount: a.filter((n) => b.includes(n) &&
      hash(baseline, "dist/utils/" + n) !== hash(candidate, "dist/utils/" + n)).length,
  addedUtilityCount: b.filter((n) => !a.includes(n)).length,
  removedUtilityCount: a.filter((n) => !b.includes(n)).length
}));
