# conductor

The standard communication interface between Source Academy and its language implementations. It is published as [`@sourceacademy/conductor`](https://www.npmjs.com/package/@sourceacademy/conductor).

## Build and test

Needs Node 24 (the version in `.node-version`; see the [Node.js version](https://docs.sourceacademy.org/developer/node-version) page).

```sh
corepack enable
yarn install
yarn build
yarn test
```

## Contributing and releases

Add a changeset with `yarn changeset` for changes that need a release, or
`yarn changeset --empty` for docs/tooling changes that do not. Versions and
changelogs are prepared in a release PR. See [Releases](docs/releases.md) for
instructions on changesets and the release process.

## Documentation

- [Working with conductor](docs/development.md): the terminology, how to implement a language, the protocol, the module interface and plugins.
- [Source Academy documentation](https://docs.sourceacademy.org).
