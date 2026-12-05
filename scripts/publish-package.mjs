// This script uses npm to publish the tested archive because Yarn cannot publish an archive file.
// It also creates the GitHub release when no release exists.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { alreadyPublished, existingRelease, releaseNotes } from "./package/release.mjs";

const directory = resolve(process.argv[2] ?? "release");
const manifest = JSON.parse(await readFile(resolve(directory, "package.json"), "utf8"));
const archive = resolve(directory, "conductor.tgz");
const commit = process.env.RELEASE_COMMIT;
assert.match(commit ?? "", /^[a-f\d]{40}$/);
assert.equal(manifest.name, "@sourceacademy/conductor");
assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
assert.ok(process.env.npm_execpath, "Run publishing through npm run release:publish");
assert.ok(process.env.GH_REPO && process.env.GH_TOKEN, "GitHub release credentials are required");
const notes = releaseNotes(await readFile(resolve(directory, "CHANGELOG.md"), "utf8"), manifest.version);
const existing = await existingRelease(process.env.GH_REPO, manifest.version, commit, process.env.GH_TOKEN);
const integrity = `sha512-${createHash("sha512").update(await readFile(archive)).digest("base64")}`;
if (!await alreadyPublished(manifest.name, manifest.version, integrity)) {
    execFileSync(process.execPath, [process.env.npm_execpath, "publish", archive, "--access", "public", "--provenance", "--ignore-scripts"], {stdio: "inherit"});
}

if (!existing) {
    const notesFile = resolve(directory, "release-notes.md");
    await writeFile(notesFile, notes);
    execFileSync("gh", ["release", "create", manifest.version, "--target", commit, "--title", manifest.version, "--notes-file", notesFile], {stdio: "inherit"});
}
