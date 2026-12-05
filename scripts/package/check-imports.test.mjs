import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { checkImports } from "./check-imports.mjs";

async function fixture(t, files) {
    const root = await mkdtemp(join(tmpdir(), "conductor-import-test-"));
    t.after(() => rm(root, {recursive: true, force: true}));
    for (const [name, content] of Object.entries(files)) {
        const file = join(root, "dist", name);
        await mkdir(dirname(file), {recursive: true});
        await writeFile(file, content);
    }
    return root;
}

test("package checks follow reexports, side-effect imports, and cycles", async t => {
    const root = await fixture(t, {
        "runner/index.js": 'export {Runner} from "../runner-hash.js";',
        "runner-hash.js": 'import "./dependency-hash.js"; export class Runner {}',
        "dependency-hash.js": 'import "./runner-hash.js";'
    });
    await checkImports(root);
});

test("package checks reject stale chunks even when public imports work", async t => {
    const root = await fixture(t, {
        "runner/index.js": 'export {Runner} from "../runner-current.js";',
        "runner-current.js": "export class Runner {}",
        "runner-stale.js": "export class Runner {}"
    });
    await assert.rejects(checkImports(root), /Unreferenced compiled chunks/);
});

test("package checks reject missing relative imports", async t => {
    const root = await fixture(t, {"runner/index.js": 'export * from "../missing.js";'});
    await assert.rejects(checkImports(root), /ENOENT/);
});
