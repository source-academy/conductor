// These functions get release notes and compare archive hashes and version tags.
// These checks prevent retries with different contents after publication.

import assert from "node:assert/strict";

export function releaseNotes(changelog, version) {
    const section = changelog.split(/^## /m).find(part => part.split(/\r?\n/, 1)[0].trim() === version);
    assert.ok(section, `No changelog entry for ${version}`);
    return section.slice(section.indexOf("\n") + 1).trim();
}

export async function alreadyPublished(name, version, integrity, request = fetch) {
    const response = await request(`https://registry.npmjs.org/${encodeURIComponent(name)}/${encodeURIComponent(version)}`);
    if (response.status === 404) return false;
    assert.ok(response.ok, `Cannot check npm publication: HTTP ${response.status}`);
    const published = await response.json();
    assert.equal(published.dist?.integrity, integrity, `${name}@${version} is already published with different contents`);
    return true;
}

export async function existingRelease(repository, version, commit, token, request = fetch) {
    const get = async resource => {
        const response = await request(`https://api.github.com/repos/${repository}/${resource}`, {
            headers: {Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json"}
        });
        if (response.status === 404) return undefined;
        assert.ok(response.ok, `Cannot check GitHub release: HTTP ${response.status}`);
        return response.json();
    };
    const tag = await get(`git/ref/tags/${version}`);
    if (tag) {
        const taggedCommit = await get(`commits/${version}`);
        assert.equal(taggedCommit?.sha, commit, "Existing version tag targets a different commit");
    }
    return get(`releases/tags/${version}`);
}
