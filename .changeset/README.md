# Changesets

Run `yarn changeset` for a change that needs a release. Choose patch/minor/major
for `@sourceacademy/conductor` and describe the user-visible
change. Commit the generated Markdown file with the code.

For documentation or tooling changes that need no release, run
`yarn changeset --empty` and commit the empty changeset instead.

`yarn changeset:status --since origin/main` checks a PR's changesets locally.
Maintainers review the generated `changeset-release/main` PR to approve a release.
See [the release guide](../docs/releases.md) for instructions and examples.
