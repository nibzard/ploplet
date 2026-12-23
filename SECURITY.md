# Security policy

## Supported versions

Only the current hosted service at `ploplet.xyz` and the latest version of the `ploplet` npm package get fixes.

## Report a vulnerability

Do not open a public issue for a security problem.

Report it privately through [GitHub security advisories](https://github.com/nibzard/ploplet/security/advisories/new) or by email to `security@ploplet.xyz`. Include:

- The affected URL, endpoint or command.
- The steps to reproduce the problem.
- The effect, for example data that an attacker can read or change.

You get a reply within seven days. We tell you when the fix is live, and we credit you if you want.

## Scope

These areas are in scope:

- Access to a Plop without its full link.
- Changes to a Plop without its write token.
- Script execution on the app origin, `ploplet.xyz`. Scripts in a published file run on the preview origin by design.
- Ways around the preview sandbox or the Content Security Policy.
- Leaks of a write token or a retry key.

## Abuse

To report a link that hosts harmful content, send the link to `abuse@ploplet.xyz`.
