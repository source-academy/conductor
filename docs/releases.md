# Releases

Changesets manages Conductor's version and changelog. The package remains public
on npm; Yarn installs dependencies and builds the package.

## Contributing

Run `yarn changeset` for a releasable change and commit its generated file. Choose
patch for a compatible fix, minor for a compatible addition, or major for a breaking
API or wire-protocol change. Do not edit `package.json`'s version by hand.

For a docs or tooling change that needs no release, run `yarn changeset --empty`.
CI runs `yarn changeset:status --since origin/main` for ordinary PRs, followed by
`yarn test` and `yarn package:check`. Release PRs skip the changeset-presence check
because versioning consumes their changesets.

## Release flow

1. A push to `main` with releasable changesets opens or updates the
   `changeset-release/main` PR. It updates `package.json`, `CHANGELOG.md`, and the
   lockfile together. The workflow dispatches CI for this branch because PRs
   created with `GITHUB_TOKEN` do not trigger ordinary PR workflows.
2. Review and merge that PR to authorize publication. Other PRs, including those
   with manual version bumps, cannot trigger publishing.
3. The workflow checks out the release PR's exact merge commit, runs tests, and
   packs the package. Every build clears `dist` first. The archive check verifies
   public JS/type entrypoints, follows compiled imports to reject stale chunks,
   and exercises `hostLoadPlugin` between its packed host and runner.
4. A separate job publishes that same archive with npm Trusted Publishing and
   provenance. It does not rebuild or install project dependencies. npm is used
   for publishing because Yarn's publishing command cannot accept a tarball.
5. The workflow creates an unprefixed version tag, such as `0.8.4`, and a GitHub
   release containing that version's Changesets changelog entry.

If publication succeeds but GitHub release creation fails, rerun the failed job.
An existing npm version is accepted only when its archive integrity matches the
checked archive. No package is republished or overwritten.

## One-time setup

- In GitHub's Actions settings, enable **Allow GitHub Actions to create and approve
  pull requests**. The workflow needs contents/pull-request write access for the
  version PR and Actions write access to dispatch its CI. Configure branch
  protection to require the `validate` check if CI must block merges.
- In the npm settings for `@sourceacademy/conductor`, add a GitHub Trusted
  Publisher with organization `source-academy`, repository `conductor`, workflow
  filename `release.yml`, and permission for direct `npm publish`. No environment
  name or `NPM_TOKEN` is used. The publish job alone has `id-token: write`.

Keep this PR in draft until the publisher settings are ready for the first release.
The workflow does not publish this branch or change repository/npm settings.

## Protocol migration coordination

PR #74's manual `1.0.0` bump will not publish merely by merging. To release that
migration as `1.0.0` through this process, replace its manual bump with a major
changeset before merging, after this tooling is adopted. Keeping a manual
`1.0.0` bump and later adding a patch changeset would release `1.0.1` instead.
