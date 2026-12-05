// This check follows relative imports to find missing files and chunks that no entry point uses.

import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import { init, parse } from "es-module-lexer";

export async function checkImports(packageRoot) {
    await init();
    const dist = resolve(packageRoot, "dist");
    const files = (await readdir(dist, {recursive: true}))
        .filter(file => file.endsWith(".js"))
        .map(file => resolve(dist, file));
    const pending = files.filter(file => file.endsWith(`${sep}index.js`));
    const reachable = new Set();
    while (pending.length) {
        const file = pending.pop();
        if (reachable.has(file)) continue;
        assert.ok(file.startsWith(`${dist}${sep}`), `Import escapes dist: ${file}`);
        reachable.add(file);
        const [imports] = parse(await readFile(file, "utf8"), file);
        for (const entry of imports) {
            if (entry.specifier?.startsWith(".")) {
                pending.push(resolve(dirname(file), entry.specifier));
            }
        }
    }
    const stale = files.filter(file => !reachable.has(file));
    assert.deepEqual(stale, [], `Unreferenced compiled chunks: ${stale.join(", ")}`);
}
