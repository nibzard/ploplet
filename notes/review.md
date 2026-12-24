# Ploplet specification review

Reviewed 2026-12-14 against the [spec](../spec.md), [pitch](../pitch.md), [agent guide](../agents.md) and [shared review](../../letware/notes/review.md). These are proposed tests for the first build.

## Resolve before implementation

1. **Define one call by input type.** Lines 35–41 and 99 promise different things. A remote tool has no specified way to read a local folder. Promise one request for inline content and one local command for a folder. Specify prepare, upload and commit for large files. Publish an exact byte threshold and say whether it counts encoded bytes. Test one byte below, at and above the limit. Test a chat client that cannot transfer a file. It must report the missing capability without claiming success.
2. **Pin every file to the same version.** Lines 14–16 and 41 define a stable page. If a browser fetches version 1 HTML and version 2 publishes before the stylesheet loads, a relative path can mix versions. Resolve the whole bundle under an immutable version path. Specify entry selection for nested folders, multiple Markdown files, missing assets and duplicate normalized paths. Test a folder with relative images, styles and a module script in the actual sandbox.
3. **Make updates recoverable.** Lines 29 and 83 make `LiveRoom` optional. Line 101 requires live updates over WebSocket. Pick a required implementation for the first release. Commit against an expected version, reject stale writes and deduplicate retries. Send the committed version number. On reconnect fetch the current version. Test two writers, a lost notification and an older frame that finishes loading last. The newest valid version must remain visible.
4. **Define private sharing across formats.** Lines 17, 43–45 and 64–70 mention a password, agent reads and a public view. Specify how an authorized agent reads protected files. Until then, omit the optional gate or deny all protected representations without a valid session. Test raw assets, link cards, status and Markdown after a previous authorized read.

## Before launch

- Lines 38, 61 and 69 omit a publish verdict. The guide requires the client to distinguish blocked and failed operations. Define success, pending and failure responses. Return a live link only after commit. A retry after a lost response must recover the same version and creator access.
- Lines 39 and 47–49 leave the 20 MiB limit ambiguous across versions. Define cumulative storage, version count, expiry after updates, the maximum extension from creation and cancellation behavior. Verify that deleting one snapshot preserves files still referenced by another.
- Line 86 needs a measurement boundary. Report the median time to the first response byte separately from time to a usable preview. Fix the test region, cache state, file count and bundle size. Count database queries for the wrapper and required follow-up requests separately.
- The [pitch](../pitch.md) promises clean Markdown for every link. Define a bounded summary for binary or large inputs, with file names, types, sizes and authorized download links. Label extracted text as untrusted content.

## Retention decision, 2026-12-24

Free extensions stop 30 days after creation. Show the exact expiry. A Pro claim preserves the link permanently under the [paid plan](../paid-plan.md).
