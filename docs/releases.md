# Changesets and releases

The Conductor repository uses the Changesets package to manage versioning and
the changelog. A changeset is a Markdown file that describes a change and the
type of release it needs.

## Add a changeset to your pull request

For a change that needs a release:

1. Run `yarn changeset` from the repository root.
2. Choose the release type for `@sourceacademy/conductor` from the table below.
3. Describe the change from the package user's perspective. Explain what changed
   and any action users need to take.
4. Commit the generated file in `.changeset/` with your code.

| Release type | Use it for |
| --- | --- |
| Patch | A bug fix that preserves compatibility. |
| Minor | New functionality that preserves compatibility. |
| Major | A change that breaks compatibility, including an API or wire-protocol change. |

For example, a compatible error-handling fix could have this changeset:

```markdown
---
"@sourceacademy/conductor": patch
---

Report evaluator errors without dropping pending output messages.
```

Write the summary for the changelog, rather than repeating your implementation
details. Do not edit the version in `package.json` by hand.

For documentation or tooling changes that need no release, run
`yarn changeset --empty` and commit the generated file instead.

## Check your pull request

Run these commands before you request a review:

```sh
git fetch origin main
yarn changeset:status --since origin/main
yarn test
```

The status command checks that your pull request includes a changeset and shows
the planned releases. If it reports a missing changeset, add one with
`yarn changeset` or `yarn changeset --empty`, as appropriate. CI runs the same
status check and tests for ordinary pull requests.

## Release flow

1. After a pull request with a releasable changeset merges into `main`, the
   workflow opens or updates the `changeset-release/main` pull request.
   Changesets updates the package version, changelog, and lockfile together.
2. Review the release pull request and its CI results. Merge it when the release
   is ready. Changesets removes the consumed changeset files, so this pull
   request skips the changeset-presence check.
3. The workflow tests and packs the exact merge commit on a fresh runner, then
   publishes the package to npm with provenance. Only a merged release pull
   request triggers publication.
4. A separate job creates the version tag and GitHub release. Tags use the
   version number without a prefix, such as `0.8.4`.

If GitHub release creation fails after publication, use **Re-run failed jobs**
on the workflow run. This retries release creation without publishing the npm
package again.
