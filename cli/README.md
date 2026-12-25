# Ploplet command line

`ploplet` publishes a file or folder to an unlisted link on
[ploplet.xyz](https://ploplet.xyz). It then reads the file list of the
server and compares it with your files. You need no account.

The link is unlisted, not private. Anyone who has the link can read all
files. A Plop expires 72 hours after its first publish. With an account
that has Pro, a Plop is permanent. Refer to [Accounts](#accounts).

## Requirements

Install Node.js 22.13 or later. The package has no dependencies of its
own. Run `ploplet --help` to see all options. Run `ploplet --version`
to see the version of the package.

## Publish

```sh
npx -y ploplet ./report
```

`-y` lets `npx` install the package without a question. If npm cannot
reach the registry, use `npx -y https://ploplet.xyz/ploplet.tgz` in the
place of `npx -y ploplet`. The command
prints the link on standard output and nothing else. The confirmation and expiry go to standard error. The exit code is `0` only when
the server commits a version and the check passes.

The command reads the file or folder that you give. It skips names that
start with a dot, and it skips `node_modules`. Review the folder first:
each remaining file is readable with the link. A file name can have 512
characters or fewer. It cannot contain `?`, `#`, `%`, a backslash or a
control character. The entry file is a root `index.html`. If there is
none, it is the only Markdown file, or the only file. To select another
file, add `--entry <path>`, for example `--entry docs/report.md`.

Add `--json` to print one JSON object in the place of the link:

```json
{
  "id": "…",
  "url": "https://ploplet.xyz/rayuka-kinato-sunaki-oneko",
  "version": 1,
  "expires_at": "2026-12-23T12:00:00.000Z",
  "retention": "temporary",
  "limits": { "versions": 10, "version_bytes": 20971520 }
}
```

`limits` holds the limits that apply to this Plop. The example shows two
of them. For a permanent Plop, `retention` is `permanent` and
`expires_at` is `null`.

An empty folder, or a folder without an entry file, stops the command
before it sends a request.

## Set a title

```sh
npx -y ploplet ./report --title "Quarterly report"
```

The viewer and the link preview show the title. Without `--title`, the
title is the name of the entry file. An update keeps the title of the
first publish, unless you give `--title` again.

## Add a version

```sh
npx -y ploplet ./report --update https://ploplet.xyz/rayuka-kinato-sunaki-oneko
```

`--update` takes the link, its four names, or the id from
`ploplet list`. The link and the title stay the same, and readers who
have the page open see the new version.

An update keeps the expiry of the Plop. When less than a day is left, the
command prints the `extend` command for the Plop.

The write token of the first publish stays valid for every later
version. An update response repeats no token. The command keeps the
first token on your machine, so you do not need to copy it.

The first form of the command also works: `ploplet ./report <id>`.

The server refuses an update in two cases, and the command prints the
reason and a way back:

- `stale`: another client added a version, or an earlier update lost its
  answer. Read `<link>.json` for the version on the server. Set
  `"version"` in the saved file to that number, then run the command
  again.
- `not_found`: the Plop expired, or the saved token is not valid for it.
  Publish the files as a new Plop.

## Keep a Plop longer

```sh
npx -y ploplet extend https://ploplet.xyz/rayuka-kinato-sunaki-oneko
```

The Plop then expires 72 hours from now. You can run the command again
at any time. A Plop expires at most 30 days after its first publish. At
that limit, the command fails and tells you to publish a new Plop. Only
the machine that published the Plop can extend it, because the command
sends the saved write token. An expired Plop cannot come back. A
permanent Plop has no expiry, so the command changes nothing.

## Download a Plop

```sh
npx -y ploplet download https://ploplet.xyz/rayuka-kinato-sunaki-oneko
```

The command saves `<four-names>.zip` in the current directory. The file
holds each version that the server stores, and a manifest. The command
does not replace a file that exists. A download needs no plan: it also
works after a Pro plan ends. Add `--json` to
print `id`, `file` and `bytes`.

`export` is a different command. It prints a private credential and
saves no files.

## Accounts

You need no account to publish. An account lets you find your Plops on a
dashboard. An account with Pro keeps them without an expiry.

```sh
npx -y ploplet login
```

The command opens a browser and prints the same link. The browser must
be on the machine that runs the command, because the answer comes back to
a local address. Enter your email address, open the link in the mail, and
confirm the access. Then each Plop that you publish from this machine
belongs to your account.

- With Pro, each Plop of your account is permanent. That includes the
  Plops that you published before you paid.
- Without Pro, a Plop expires as usual.
- A machine without a browser, such as a runner, uses an update key. Make
  one for a permanent Plop on the dashboard, and set it as
  `PLOPLET_WRITE_TOKEN`.

`npx -y ploplet logout` ends the access of this machine. Your Plops stay
in your account.

## Keep a Plop without an expiry

```sh
npx -y ploplet keep https://ploplet.xyz/rayuka-kinato-sunaki-oneko
```

The link and all versions stay the same. This needs Pro.

- When you are signed in and the Plop belongs to your account, the
  command keeps it at once.
- When the Plop has no owner, the command prints a private link and
  waits. Open the link, sign in and confirm. Do not share this link: the
  first account that uses it gets the Plop. The link works for 30
  minutes.

After an account keeps a Plop, its first write token no longer works.
The command replaces it with an update key in the saved file. If you stop
the command before that, run it again.

## Delete a Plop

```sh
npx -y ploplet delete https://ploplet.xyz/rayuka-kinato-sunaki-oneko
```

The server deletes every version and every file at once, and the link
returns 404. Open viewers reload and show that the link is unavailable.
The command then removes the saved record. A new version does not
remove an older one, so delete a Plop that holds something it should
not. Only the machine that published the Plop can delete it. Add
`--json` to print `status`, `id` and `url`.

## Files that may hold secrets

The command refuses to publish files whose names suggest keys or
passwords, for example `server.pem`, `id_rsa`, `secrets.json`,
`credentials.txt` or `app.sqlite`. It sends nothing. A dry run marks
each of them with `(sensitive)`. Leave them out of the folder, or add
`--include-sensitive` when the user asked to share them. The command
already skips every name that starts with a dot, such as `.env`.

## Dry run

```sh
npx -y ploplet ./report --dry-run
```

The command lists the files, their sizes, the total, the entry file and
how each file travels. For an update, it also shows the saved version
and the expiry. It sends nothing and writes no file. It exits with code
`1` when there is no entry file or when the Plop is past its expiry.

## List

```sh
npx -y ploplet list
```

The command shows each Plop that this machine can update: the id, the
version, the expiry and the link. It prints no token, and it asks no
server.

- `(expired)` comes after a Plop that is past its expiry.
- `(check failed)` comes after a Plop whose last check from this machine
  did not pass. Do not share that link before an update passes the
  check.
- `(not checked)` comes after a record that holds no result of a check.

A record of another server in the same directory is not in the list. The
command prints `Skipped <file>` for it on standard error.

Add `--json` to print a JSON array with `id`, `url`, `version`,
`expires_at`, `permanent`, `expired` and `verified` for each Plop.

To publish a folder that has the name of a command, such as `list`,
`keep` or `download`, write `./list`, `./keep` or `./download`.

## Where the command keeps the write token

The command saves one JSON file for each Plop in
`~/.ploplet/<server host>/<id>.json`. The file mode is `0600` and the
directory mode is `0700`, so only your user can read them. The command
never prints the token during publish, update, extend, delete or list;
only `export <link>` prints it when you need to move credentials to
another machine.

`login` saves the credential of your account in `account.json` in the
same directory, with the same modes. The command sends it only to the
server that you signed in to. The record of a Plop that your account
owns holds no token.

## Export, `--extend` and `--retry-key`

- `npx -y ploplet export <link>` prints the private write token or update
  key for a saved Plop so another machine or CI job can update, extend or delete it
  by setting `PLOPLET_WRITE_TOKEN`. Add `--json` for `{ id, url, write_token }`.
- `--extend` (with `--update <link>`) updates the files and moves the
  expiry to 72 hours from now in one step.
- `--retry-key <key>` (32–128 chars, e.g. a UUID) lets you safely retry
  an interrupted publish without creating a duplicate Plop.

If you lose that file, you cannot update the Plop. Publish a new one.

The command sends a write token only to the server that the saved link
names. One directory can hold the Plops of more than one server.

To update a Plop that a different client made, create the file yourself.
It needs the link, the write token and the current version:

```json
{
  "url": "https://ploplet.xyz/<link>",
  "write_token": "plp_w_...",
  "version": 1
}
```

The command sends no token from a file without a link, because that file
can belong to any server. Without `title`, an update gives the Plop the
name of the entry file as its title.

## Environment

- `PLOPLET_URL` sets the server. The default is `https://ploplet.xyz`.
  Use `http://127.0.0.1:8787` for a local server.
- `PLOPLET_HOME` sets the directory for the update credentials. The
  command saves the files directly in it. The default is
  `~/.ploplet/<server host>`, for example `~/.ploplet/ploplet.xyz`. Use
  a directory that only your user can read.
- `PLOPLET_WRITE_TOKEN` supplies a private write token (from `export`) or
  an update key (from the dashboard) for `--update`, `extend`, `delete`,
  `download` or `keep` on a machine without saved credentials.

Without a saved write token, this machine cannot add a version later. The
command makes sure that it can save the token before it sends the first
request. If the directory is not writable, it stops and says why. If the
save fails after the server commits, the command prints the live link on
standard error, exits with code `1`, and says that this machine cannot
update the Plop.

## Limits

A version holds up to 100 files and 20 MiB in total. A Plop holds up to
ten versions. With Pro, a version holds up to 100 MiB, and a Plop holds
up to 50 versions. Content up to 30,720 bytes goes in one request. Larger
content uses uploads: the server lists the files that it needs, the
command uploads them, and then it commits one time. A file that is not
UTF-8 text and not a png, jpg, jpeg, webp, gif, avif, pdf, mp4 or webm
file always goes by upload.

## If the check fails

The command prints the reason on standard error, prints no link and
exits with code `1`. The server can hold the new version at that point.
The update credentials are saved before the check, so you can publish a
corrected version with `--update`. `ploplet list` marks the Plop with
`(check failed)` until then.

## For maintainers

The npm package is this directory. It ships `ploplet.mjs` only.
Operator scripts live in `../scripts/`. To see
the contents of the package, run `npm pack --dry-run` in this directory.
