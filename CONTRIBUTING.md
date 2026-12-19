# Contributing to Ploplet

Thank you for your help. This page tells you how to set up the project and send a change.

## Before you start

- For a bug, open an issue with the steps to reproduce it.
- For a new feature, open an issue first. Ploplet keeps a small scope on purpose. Read the limits in [agents.md](agents.md) before you propose new code.
- For a security problem, do not open an issue. Follow [SECURITY.md](SECURITY.md).

## Set up

1. Install Node.js 24 with npm 11. The lockfile needs npm 11. The `ploplet` command itself runs on Node.js 22.13 or later.
2. Run `npm ci`.
3. Run `npm run dev`. The app starts at `http://127.0.0.1:8787`.

## Check your change

Run the quality gate:

```sh
npm run build && npm test && npm run lint
```

- `npm test` runs the Node.js tests and the Workers runtime tests.
- Add a test for each behavior that you change.
- For changes to the publish flow or the viewer, read [DOGFOODING.md](DOGFOODING.md). Do the manual checks that apply.
- Put each database change in a new numbered file in `migrations/`. Do not edit an old migration.

## Write

- Write documentation in plain, short sentences. Use the active voice and the present tense.
- Follow the seven rules for Git commit messages. Keep the subject line to 50 characters, in the imperative mood: "Add a dry-run flag", not "Added a dry-run flag".
- Use the commit body to explain what changed and why.

## Send a pull request

1. Create a branch from `main`.
2. Make one change for each pull request.
3. Fill in the pull request template.
4. Make sure that the checks pass.

By contributing, you agree that your contribution is under the [MIT License](LICENSE).
