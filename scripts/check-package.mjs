// This script tests the archive because its contents can differ from the local build output.

import assert from "node:assert/strict";
import { access, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { extractSync } from "tar";
import { checkImports } from "./package/check-imports.mjs";
import { smokeTest } from "./package/smoke-test.mjs";

const temporary = await mkdtemp(join(tmpdir(), "conductor-package-"));
try {
    extractSync({input: await readFile(resolve(process.argv[2])), cwd: temporary, strict: true});
    const packageRoot = join(temporary, "package");
    const manifest = JSON.parse(await readFile(join(packageRoot, "package.json"), "utf8"));
    const expected = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
    assert.equal(manifest.name, expected.name);
    assert.equal(manifest.version, expected.version);
    assert.deepEqual(manifest.exports, expected.exports);
    await checkImports(packageRoot);
    const exports = {};
    for (const [name, paths] of Object.entries(manifest.exports)) {
        await access(resolve(packageRoot, paths.types));
        exports[name] = await import(pathToFileURL(resolve(packageRoot, paths.import)).href);
    }
    await smokeTest(exports);
    console.log(`Validated ${manifest.name}@${manifest.version}: public exports, chunk graph, and plugin-loading RPC`);
} finally {
    await rm(temporary, {recursive: true, force: true});
}
