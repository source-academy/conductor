import assert from "node:assert/strict";
import test from "node:test";
import { alreadyPublished, existingRelease, releaseNotes } from "./release.mjs";

test("release notes contain only the selected version", () => {
    assert.equal(releaseNotes("# Conductor\n\n## 0.8.4\n\n### Patch Changes\n\nFix packaging.\n\n## 0.8.3\n\nOlder release.\n", "0.8.4"), "### Patch Changes\n\nFix packaging.");
    assert.throws(() => releaseNotes("## 0.8.3\nOlder release.", "0.8.4"), /No changelog entry/);
});

test("publishing retries accept the exact existing archive", async () => {
    const request = async () => new Response(JSON.stringify({dist: {integrity: "sha512-matches"}}));
    assert.equal(await alreadyPublished("@sourceacademy/conductor", "0.8.4", "sha512-matches", request), true);
    await assert.rejects(alreadyPublished("@sourceacademy/conductor", "0.8.4", "sha512-other", request), /different contents/);
});

test("only a registry 404 means a version is unpublished", async () => {
    assert.equal(await alreadyPublished("@sourceacademy/conductor", "0.8.4", "unused", async () => new Response(null, {status: 404})), false);
    await assert.rejects(alreadyPublished("@sourceacademy/conductor", "0.8.4", "unused", async () => new Response(null, {status: 503})), /HTTP 503/);
});

test("an existing annotated or lightweight tag must resolve to the release commit", async () => {
    const request = async url => new Response(JSON.stringify(url.includes("/commits/") ? {sha: "release-commit"} : {}));
    assert.ok(await existingRelease("source-academy/conductor", "0.8.4", "release-commit", "token", request));
    await assert.rejects(existingRelease("source-academy/conductor", "0.8.4", "different-commit", "token", request), /different commit/);
});

test("GitHub authentication errors stop a release instead of treating it as new", async () => {
    await assert.rejects(existingRelease("source-academy/conductor", "0.8.4", "release-commit", "token", async () => new Response(null, {status: 401})), /HTTP 401/);
    assert.equal(await existingRelease("source-academy/conductor", "0.8.4", "release-commit", "token", async () => new Response(null, {status: 404})), undefined);
});
