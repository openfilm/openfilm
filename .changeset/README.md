# Changesets

Each file here says which packages a pull request changes and how (`patch`, `minor`, `major`), with a line for the
changelog. `pnpm changeset` writes one; a release pull request turns them into the new version and its changelogs
(`pnpm changeset version`), and `openfilm` is published to npm from it. All the packages share one version (`fixed`
in config.json); the tag `v<version>` records each release. See CONTRIBUTING.md, Releases.
