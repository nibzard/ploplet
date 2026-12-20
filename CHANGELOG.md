# Changelog

This file lists the notable changes to the `ploplet` command line and the hosted service. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- `ploplet extend <link>` and `POST /v1/extend` set the expiry to 72 hours from now. A Plop expires at most 30 days after its first publish. The MCP endpoint has a `ploplet_extend` tool.
- `--update` takes the link or its four names, as well as the id.
- `--json` prints `id`, `url`, `version` and `expires_at` for a publish or an extend. `list --json` prints a JSON array.
- `--entry <path>` selects the entry file.
- An update with less than a day left prints the `extend` command.
- The home page answers common questions, also as FAQPage data.

### Changed

- `robots.txt` allows the home page and the agent documents. Viewer links stay blocked.
- `/SKILL.md` says that standard output holds only the link, and that an update keeps the expiry.
- Open viewers show a later expiry after an extend.

## [0.0.5] - 2026-12-20

### Added

- `--title <text>` gives a Plop a title.
- The 404 page shows the full link, so readers can copy it into a bug report.

### Changed

- The home page examples are regular Plops with long-lived links. The `/examples/<key>` route is gone.
- New links are four generated names, for example `rayuka-kinato-sunaki-oneko`. They replace the `<name>-<token>` and `/p/<id>` formats. Links in the old formats stop working.

## [0.0.4] - 2026-12-19

### Changed

- The project is open source under the MIT License.
- The npm package lists the repository and the issue tracker.

## [0.0.3] - 2026-12-19

### Changed

- The main command is `npx -y ploplet`. The command prints this form in its hints.
- `/SKILL.md` covers the command line only. The HTTP requests moved to `/http.md`.
- `/ploplet.tgz` always serves the current archive.
- The home page prompt is one line.

## [0.0.2] - 2026-12-19

### Changed

- After a publish, the command prints one confirmation with the file count and the expiry.
- The link is on its own line, so people can copy it and scripts can read it.
- `ploplet list` shows how to update each Plop.

## [0.0.1] - 2026-12-18

### Added

- First release of the command line. It publishes a file or a folder, then checks the stored files against yours.
- `--update`, `--dry-run` and `list`.
- The command saves update credentials on your computer.

[Unreleased]: https://github.com/nibzard/ploplet/compare/v0.0.5...HEAD
[0.0.5]: https://github.com/nibzard/ploplet/compare/v0.0.4...v0.0.5
[0.0.4]: https://github.com/nibzard/ploplet/compare/v0.0.3...v0.0.4
[0.0.3]: https://github.com/nibzard/ploplet/compare/v0.0.2...v0.0.3
[0.0.2]: https://github.com/nibzard/ploplet/compare/v0.0.1...v0.0.2
[0.0.1]: https://github.com/nibzard/ploplet/releases/tag/v0.0.1
