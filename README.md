# Ploplet

[![CI](https://github.com/nibzard/ploplet/actions/workflows/ci.yml/badge.svg)](https://github.com/nibzard/ploplet/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/ploplet)](https://www.npmjs.com/package/ploplet)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

Ploplet publishes a file or a folder to an unlisted link. Your coding agent makes a report, a chart or a small site. Ploplet gives you a link that you can open on any device or send to anyone. You need no account. An optional account shows your Plops on a dashboard, and Pro keeps them without an expiry.

```sh
npx -y ploplet ./report
```

The hosted service runs at [ploplet.xyz](https://ploplet.xyz). Free publishing is live. Pro and Single Keep have a [waitlist](https://ploplet.xyz/#pricing). See the [paid plan](paid-plan.md) for launch scope.

## Use it with an agent

Paste this prompt into your agent:

```text
Publish what you just made with Ploplet. Read https://ploplet.xyz/SKILL.md, upload the files, and send me the link.
```

Send the prompt when the agent is idle. A message that arrives during a tool call can look like injected text, and a careful model can refuse it.

The agent reads the skill, runs the command and sends you the link.

- [`/SKILL.md`](https://ploplet.xyz/SKILL.md) covers the command line. It is short, because most agents have a shell.
- [`/http.md`](https://ploplet.xyz/http.md) covers agents without a shell or Node.js. It gives the HTTP requests, the upload check and the credentials.
- `GET /.well-known/search?q={query}` searches the public documents and returns Markdown. It does not search Plops.
- `POST /mcp` is a Model Context Protocol (MCP) endpoint with four tools: `ploplet_publish`, `ploplet_extend`, `ploplet_delete` and `ploplet_status`.

## Use the command line

The npm package `ploplet` needs Node.js 22.13 or later. It has no dependencies.

| Command                                   | What it does                                                |
| ----------------------------------------- | ----------------------------------------------------------- |
| `npx -y ploplet ./report`                 | Publishes a file, or the folder that holds the entry file.  |
| `npx -y ploplet ./report --dry-run`       | Lists the files and sends nothing.                          |
| `npx -y ploplet ./report --update <link>` | Adds a version at the same link. The expiry stays the same. |
| `npx -y ploplet extend <link>`            | Sets the expiry to 72 hours from now, up to 30 days in all. |
| `npx -y ploplet delete <link>`            | Deletes every version and file now.                         |
| `npx -y ploplet list`                     | Shows the Plops that this computer can update.              |
| `npx -y ploplet download <link>`          | Saves a zip file with every version.                        |
| `npx -y ploplet login`                    | Signs in, so that new Plops belong to your account.         |
| `npx -y ploplet keep <link>`              | Keeps a Plop without an expiry. This needs Pro.             |

Add `--json` to get `id`, `url`, `version`, `expires_at`, `retention` and `limits` as one JSON object. Add `--entry <path>` to select the file that the link opens.

After a publish, the command compares the path, size and SHA-256 digest of each stored file with your files. It prints the link on standard output only when this check passes.

If npm cannot reach the registry, run `npx -y https://ploplet.xyz/ploplet.tgz ./report`. That address always serves the current version.

The agent instructions at `/SKILL.md` name an exact version, for example `npx -y ploplet@0.0.6`. A new npm release reaches agents only after a deploy names it.

See the [command line README](cli/README.md) for all options.

## What readers see

A link looks like `https://ploplet.xyz/rayuka-kinato-sunaki-oneko`. The Worker makes the four names when it creates the Plop. They carry 73.5 bits of randomness, so nobody can find a Plop by trying links. The link opens a full-screen viewer.

- HTML runs in a sandboxed frame on a separate origin, `preview.ploplet.xyz`.
- The viewer shows Markdown, images, PDF files and video.
- When the agent publishes a new version, open pages reload to show it.
- Add `.json` to a link for the file list, or `.md` for Markdown.
- Add `?clean=1` to hide the viewer controls.

## Limits

| Limit                         | Free                            | Pro          |
| ----------------------------- | ------------------------------- | ------------ |
| Files in one version          | 100                             | 100          |
| Size of one version           | 20 MiB                          | 100 MiB      |
| Inline content in one request | 30,720 bytes                    | 30,720 bytes |
| Versions in one Plop          | 10                              | 50           |
| Lifetime                      | 72 hours from the first version | Permanent    |
| Lifetime with `extend`        | 30 days from the first version  | Permanent    |
| Password                      | No                              | Yes          |

The size limit is for each version, not for all versions together. A full Plop accepts a new version after you remove an old one on the dashboard. Every creator can export a Plop at any time, with or without a plan.

The link is unlisted, not private. Without a password, anyone who has the full link can read every file. Publish only what you want to share.

## Run your own copy

Ploplet runs on Cloudflare Workers, with D1 for data, R2 for files and one Durable Object for live reload.

1. Install Node.js 24 with npm 11. Run `npm ci`.
2. Run `npm run dev`. This applies the local D1 migrations and starts Wrangler at `http://127.0.0.1:8787`.
3. In a second terminal, run `PLOPLET_URL=http://127.0.0.1:8787 npm run --silent cli -- pitch.md`.
4. Open the link that the command prints.

Accounts need the Letware account Worker, which is not in this repository. Without the `ACCOUNT` binding, accounts and Pro are off, and everything else works.

The command line uses `https://ploplet.xyz` unless you set `PLOPLET_URL`. It stores update credentials under `~/.ploplet/<host>`. Set `PLOPLET_HOME` to change this directory.

To deploy, see [Operations](docs/operations.md).

## Project layout

| Path          | Contents                                                              |
| ------------- | --------------------------------------------------------------------- |
| `src/`        | The Worker: routes, publish, viewer and the shared `core/` primitives |
| `cli/`        | The `ploplet` npm package                                             |
| `migrations/` | D1 schema migrations                                                  |
| `test/`       | Node.js tests and Workers runtime tests                               |
| `public/`     | Static assets and the command archives                                |
| `examples/`   | The files of the home page examples                                   |
| `spec.md`     | The product specification                                             |
| `notes/`      | Research and evaluation notes                                         |

## Contribute

Read [CONTRIBUTING.md](CONTRIBUTING.md). Run `npm run build && npm test && npm run lint` before you open a pull request.

- Report a security problem privately. See [SECURITY.md](SECURITY.md).
- Report abuse of a link to `abuse@ploplet.xyz`.
- Follow the [code of conduct](CODE_OF_CONDUCT.md).

## License

[MIT](LICENSE)
