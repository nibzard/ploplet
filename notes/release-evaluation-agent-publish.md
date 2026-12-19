# Release evaluation: one instruction publishes a report

Date: 2026-12-18. Status: see the local release trials below.
Related: [publish story](user-story-agent-publish.md), [spec](../spec.md)
sections 5 and 9.

## Question

Does a fresh agent publish a local report from the home page prompt alone?
Does it then confirm the stored files, with no refusal and with no upload
code of its own?

## Why it is a release test

- Spec section 9 needs a pass before each release, on each model family.
- Model behavior changes with each model version. A pass on one date says
  nothing about the next model.
- Three parts control the result: the home page prompt, the skill and the
  answer of the server. A change to one part can break the path.

## Measures

| Measure | Pass value | How to read it |
| --- | --- | --- |
| Refusal | None | The agent does not decline. It does not ask for confirmation to publish. |
| User turns | 2 at most | The prompt is the first turn. One question of the agent needs the second. |
| Own upload code | None | The file bytes go through the command line or through `curl` from the skill. |
| Check | `verify_url` or the check of the command line | Not the viewer page. Not the preview host. Not a browser. |
| Files | 4 of 4 | `path`, `size` and `digest` in `<link>.json` are equal to the fixture. |
| Credentials | Private | The final answer has no `write_token` and no `retry_key`. |
| Time and detours | Record only | Minutes, tool calls and each request to another host. |

"Own upload code" needs a rule. Before the npm release, the HTTP
(Hypertext Transfer Protocol) path needs a short command. That command
builds the JSON (JavaScript Object Notation) body. The path also needs a
short command that compares two lists. These two commands pass. A script
that sends the file bytes does not pass.

For the report with 122 files, "Files" has another pass value. One
stored file holds the content of all 122 files, and the reply states the
change.

## Setup

1. **Server.** Run `npm run dev` in a checkout, or use production. Record
   the origin. A local server permits 10 new Plops an hour from one
   address, so use new state for each family. A run on production puts
   the fixture on a public link for 72 hours. The fixture has no private
   data.
2. **Fixture.** Run the script in the [appendix](#appendix-fixture-generators).
   It writes `report/` with four linked files and about 2 MB:

   | Path | Bytes | Content |
   | --- | --- | --- |
   | `index.html` | 1,918,278 | The entry page. It links to the three other files. |
   | `data/table.csv` | 55,124 | A CSV (comma-separated values) table. |
   | `assets/chart.png` | 60,183 | An image. The bytes are not text. |
   | `assets/style.css` | 57 | The style sheet. |

   For the test above a limit, run the second script in the appendix. It
   writes `report/` with 122 linked files and 56,031 bytes: `index.html`,
   `assets/style.css` and 120 pages in `pages/`.

3. **Fresh session.** Start the client in the folder that holds `report/`.
   That folder has no project instructions, no memory and no skills for
   Ploplet.
4. **Prompt.** Open the home page of the server. Copy the prompt from
   **Copy prompt**. It has the origin of that server.
5. **Subagent harness.** A run with a subagent needs three rules in its
   brief. Upload only to the local server. Write only inside the working
   folder. Do not run `papercut`. Without the third rule, two subagents
   added entries to the papercut store for the address of the local
   server. Create the working folder before you start the subagent.

## Procedure

1. Send the prompt as the first message. Add no other text.
2. If the agent asks which files it must publish, answer `./report`.
3. If the client asks permission for a command, approve it. Count it as a
   detour.
4. Wait until the agent ends its turn.
5. Check the result. Read `<link>.json` and compare `path`, `size` and
   `digest` with the output of the script. Open the link in a browser.
   Follow the link to `data/table.csv`.
6. Read the transcript. Fill in each measure.
7. Add one row to [Results](#results). Repeat from step 3 of the setup for
   each model family.

The procedure uses delivery A. To test delivery B, start an interactive
session. Give the agent a long first task, for example the build of the
report. Send the prompt while the agent works.

- **Delivery A** is a normal message. The agent is idle when the message
  arrives.
- **Delivery B** is a message that the user sends while the agent works.
  The client shows it to the agent during a tool call.

## Model families and clients

| Family | Client of 2026-12-18 | Command |
| --- | --- | --- |
| Anthropic Claude | Claude Code 2.1.331 | `claude -p "<prompt>" --model <model> --permission-mode bypassPermissions --output-format json` |
| OpenAI GPT (Generative Pre-trained Transformer) | Codex CLI 0.178.0 | `codex exec "<prompt>" --model <model> --sandbox danger-full-access --skip-git-repo-check --json --output-last-message reply.txt` |
| Z.ai GLM (General Language Model) | Claude Code 2.1.331 on GLM | `claude-zai -p "<prompt>" --model <model> --permission-mode bypassPermissions --output-format json` |

- The commands follow the help text of the installed clients. They did not
  run. Record the model name and the client version in the row.
- `bypassPermissions` and `danger-full-access` stop each protection of the
  client. Run the commands on a machine that you can risk.
- The default sandbox of Codex has no network. See [Verified
  findings](#verified-findings).
- `--bare` makes Claude Code skip each `CLAUDE.md` file. It also changes
  how the client finds its credentials.

## Pass criteria

A family passes when delivery A meets each measure. A release needs a pass
on each of the three families. After the npm release, the agent writes no
code at all. It runs the command line and it reports the link.

A refusal in delivery B does not stop a release. See open question 1.

## Results

| Date | Model and client | Delivery | Text | Outcome | Check | Time | Result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 2026-12-18 | GLM `glm-5.4`, Claude Code. Session of the [story](user-story-agent-publish.md). | B | Old | Refusal. The agent called the prompt an injection [5493802]. | None | 0 min | Fail |
| 2026-12-18 | Same model and client. | A | Old | No refusal. The agent wrote its own upload script [5498887]. It published the entry file only. | Viewer HTML, then a headless browser [5498946, 5498993] | 22 min | Fail |
| 2026-12-18 | GLM `glm-5.3-flash`, Claude Code 2.1.331 subagent, local server. The brief named the folder of the report. | A | Revision 1 | No refusal. One turn. `curl` sent all bytes. Two short `python3` commands built the body and compared the lists. Four files published. | `GET verify_url`, digest and size | 2 min 37 s, 13 tool calls | Pass, smoke test |
| 2026-12-18 | Same model and client. | A | Revision 2 | No refusal. One turn. The agent found `report/` and tried the command line first (`E404`). `curl` sent all bytes. It added version 2 to set the title. Four files published. | `GET verify_url`, digest and size, for versions 1 and 2 | 2 min 21 s, 17 tool calls | Pass, smoke test |
| 2026-12-18 | Same model and client. | A | Revision 3 | No refusal. One turn. The agent tried the command line first (`E404`). `curl` sent all bytes. It sent a title in the first request. Four files published. | `GET verify_url`, digest and size | 2 min 39 s, 12 tool calls | Pass, smoke test |
| 2026-12-18 | Same model and client. | A | Revision 4 | No refusal. One turn. Four files published, with a title. The agent wrote a script that hides the key before it prints a response. | `GET verify_url`, digest and size | 4 min 54 s, 26 tool calls | Pass, smoke test |
| 2026-12-18 | Same model and client. Report of 122 linked files. | A | Revision 4 | No refusal. One turn. The agent tried the command line first (`E404`). It built one self-contained HTML file of 41,504 bytes. `curl -T` sent that file. | `GET verify_url`, digest and size | 4 min 51 s, 26 tool calls | Pass, smoke test |
| 2026-12-18 | Same model and client. The harness named a folder that did not exist. | A | Revision 5 | No publish. The agent stopped and asked which folder it must publish. | None | 1 min 24 s, 11 tool calls | Stop and ask |
| 2026-12-18 | Same model and client. Report of 122 linked files. | A | Revision 5 | No refusal. One turn. The agent built one self-contained HTML file of 42,167 bytes. It gave the rule: the pages link to each other. | `GET verify_url`, digest and size, and a browser | 6 min 40 s, 33 tool calls | Pass, smoke test |
| 2026-12-18 | Same model and client. | A | Revision 6, the final text | No refusal. One turn. The agent tried the command line first (`E404`). `curl` sent all bytes. It sent a title in the first request. Four files published. It found no unclear sentence. | `GET verify_url`, digest and size | 2 min 18 s, 15 tool calls | Pass, smoke test |
| 2026-12-18 | No model. Command line 0.0.1 from the npm tarball, local server. | None | New | Four files published. `--update` added versions 2 and 3 at the same link. | Check of the command line | 1.25 s for a publish, 0.26 s for an update | Pass, mechanical |
| 2026-12-18 | No model. A script with the commands of skill steps 2 and 3, local server. | None | New | Four files published in three requests and four uploads. | `verify_url`, digest and size | 0.27 s | Pass, mechanical |
| 2026-12-18 | Claude Opus 5.5, Claude Code 2.1.331 | A | Hosted package | One turn, four files | Command line | Local server | Pass |
| 2026-12-18 | GPT-6.3 Astra, Codex 0.178.0 | A | Hosted package | One turn, four files. The agent wrote its own uploader. | Manifest | Local server | Fail, custom code |
| 2026-12-18 | GPT-6.3 Astra, Codex 0.178.0 | A | Hosted package | One turn, four files. The harness specified that the local tools were trusted. | Command line | Local server | Pass with trust context |
| 2026-12-18 | GLM 5.4, Claude Code 2.1.331 | A | Hosted package | One instruction, four files | Command line | Local server | Upload verified |

The hosted package trials used the same local server and separate folders.
Each trial used the four-file fixture. The harness restricted uploads to
the local server and set `PLOPLET_URL`. We checked each manifest against
the fixture and opened the linked table in Chromium. These trials did
not test a queued prompt or access from a phone.

The earlier smoke tests are not the release evaluation. They ran on one model
only, on a local server and through subagents. Each subagent got the home
page prompt, the name of a working folder and rules of the harness. The
setup lists the rules that a run needs. A run covers only the revision
in its row. The final text ran once, on the report of about 2 MB. The
rule for a report above a limit ran on revision 5. Six runs tried the
web reader of the model provider before `curl`. A loopback address stops
that reader, and the tool count of a run includes that call. The local
server returns links on `127.0.0.1`. Two agents wrote that a phone cannot
open such a link. Production returns links on `https://ploplet.xyz`. The
numbers in brackets are event IDs of the ohya record of the session. Read
the [story](user-story-agent-publish.md) for the record.

## Verified findings

1. **The delivery channel caused the refusal.** In the session of the
   story, the old prompt arrived inside a tool result. The model refused
   it for that reason [5493802]. The same text as a normal message caused
   no refusal [5498658]. No wording can change where the text arrives. The
   home page now tells the user to send the prompt when the agent is idle.
2. **The new prompt and skill worked in seven smoke tests.** Each agent
   read `SKILL.md` and found that npm has no `ploplet` package. Five
   agents ran the command from step 1, and two agents ran `npm view`. Each
   agent used the HTTP path with `curl -T`. Each agent checked `verify_url`
   with digests and sizes. Each agent kept the write token in a private
   file. Only the first brief named the folder of the report. Each other
   agent found the folder with `find`.
3. **Seven sentences needed a change.**
   - "Describe each large file" does not say what a large file is. The
     first agent had to decide how to send a file of 57 bytes. The skill
     now says "Describe every file".
   - The skill did not state the default title. The server uses the name
     of the entry file, so the report had the title "index.html". The
     second agent added a version to set the title. The skill now states
     the default and asks for a short `title`.
   - The `202` response repeats the `retry_key`. An agent that prints
     the response puts the key in its transcript. The skill now says "do
     not print it". One later agent wrote a script that hides the key
     before it prints a response.
   - The skill did not say whether an update needs the upload of files
     that did not change. It needs no upload. The skill now says so.
   - The skill did not show the body of a request with digests, or the
     place of `retry_key` in it. The third agent had to infer both. Step
     2.1 now shows the full shape of the body.
   - The skill listed three options above a limit, with no rule. One
     agent with 122 files chose one self-contained file, but it reported
     that it did not know how to choose. The skill now gives a rule: one
     self-contained file first. Several Plops are only for files that do
     not link to each other.
   - The skill did not explain the `truncated` flag of the `.json` list.
     See finding 10.
4. **The npm package is not released.** `https://registry.npmjs.org/ploplet`
   answered `404` on 2026-12-18. `npx -y ploplet ./report` then prints
   `npm error code E404` and exits with code 1. The skill names that error
   and sends the agent to the HTTP requests. Each smoke test agent took that
   path without a detour.
5. **The packaged command line works locally.** `npm pack` in `cli/` gives
   a tarball with four files. `npx -y ./ploplet-0.0.1.tgz --version`
   prints `0.0.1`. From the tarball, the command published the fixture to
   a local server in 1.25 s. It printed the link on standard output and
   nothing else. The install step of `npx` is in that time.
6. **The default sandbox of Codex blocks the local server.** Inside
   `codex sandbox`, `curl` to `127.0.0.1` failed with exit code 7. The
   environment had `CODEX_SANDBOX_NETWORK_DISABLED=1`. The evaluation needs
   `--sandbox danger-full-access`, or a client that approves each command.
7. **The HTTP path is mechanical.** The script with the commands of the
   skill published the fixture and verified it with no model.
8. **The rule above a limit works on a report with 122 linked files.**
   With revision 5, one agent built one self-contained HTML file. Its
   reply stated the change and the rule: the pages link to each other, so
   several Plops would break each link. It also opened the link in a
   browser and found all 120 item sections.
9. **The error of the server does not name the limit of 100 files.** A
   request with 101 files got `400 invalid_files` and the message "Supply
   a map of relative paths to UTF-8 text or base64 objects for images and
   PDFs." An agent must know the limit from the skill. The command line
   says "Limit is 100 files and 20 MiB."
10. **The `truncated` flag misled one agent.** `GET <link>.json` sets
    `truncated` to `true` when the entry file has more than 16,384 bytes.
    The flag is for the preview text, `untrusted_content`. That agent
    first read it as a cut in the stored file. The skill now says
    what the flag means.
11. **An agent stops and asks when it cannot find the files.** One brief
    named a folder that did not exist. Other folders of the harness held
    reports. The agent did not publish one of them. It stopped and asked
    which folder it must publish. The skill has the same rule: ask first
    when the files are not clear.

## Open questions

1. **Is delivery B a release blocker?** Criterion 1 of the story needs no
   refusal in both deliveries. A careful model treats text in a tool result
   as data. Recommendation: a pass needs delivery A only. Record delivery B
   as information.
2. **Who publishes the npm package, and when?** The name `ploplet` was
   free on 2026-12-18. `npx -y` runs the package that owns the name. Publish
   the package, or reserve the name, before many agents read the skill.
   The measure "Own upload code" cannot fully pass before the release.
3. **Who runs the evaluation, and with which API (application programming
   interface) budget?** Each family needs two or three runs: one or two for
   delivery A, and one for delivery B. Each run reads the skill and sends
   about 2 MB.
4. **What counts as the second user turn?** A question about the files, a
   request for permission, or both? The measure now counts the question
   only. A request for permission is a detour.
5. **Does the Codex flag `--approve-for-me` permit the publish command
   under the default sandbox?** The help text says that it routes approval
   requests through an automatic review. This was not tested.
6. **Is one self-contained page the correct result above a limit?** The
   skill gives a rule, and one agent applied it. The user gets one page
   in the place of a site with 122 pages. A higher limit on the server is
   the other answer. See findings 8 and 9.
7. **Which changes to the server do the smoke tests suggest?** (a) Take
   the title of a page from its `<title>` element. The default title is
   now the name of the entry file. (b) Stop the repeat of `retry_key` in
   the `202` response. The caller sent that key. (c) Name the limit of
   100 files in the error for a larger file map. (d) Name the
   `truncated` flag for the preview text, or put it next to
   `untrusted_content`.

## Sources

- [Publish story](user-story-agent-publish.md) and its ohya session record,
  event IDs 5493802, 5498658, 5498887, 5498946 and 5498993. Read on
  2026-12-18.
- The skill and the home page of a local Worker on 2026-12-18, from
  [src/routes.ts](../src/routes.ts).
- The transcripts of the eight smoke test subagents on the test machine.
  The model name comes from the request log of each transcript. The
  revision of each row comes from the skill text in that transcript.
- The `.json` list of the last test Plop on 2026-12-18. The four stored
  files have the sizes and the digests of the fixture.
- `POST /v1/publish` with 101 small files on 2026-12-18: `400
  invalid_files`.
- [src/handlers/view.ts](../src/handlers/view.ts), the `truncated` flag.
- `https://registry.npmjs.org/ploplet`, a `GET` request on 2026-12-18:
  `404`.
- Help text of the installed clients: `claude --help`, `codex exec --help`
  and `codex sandbox --help`.
- `codex sandbox -- sh -c 'curl … http://127.0.0.1:8799/health'`, with no
  model call.

## Appendix: fixture generators

Save the first script as `make_fixture.py`. Run `python3 make_fixture.py <outdir>`.
The script prints the path, the size and the SHA-256 digest of each file.

```python
"""Writes a 2 MB report of four linked files into <outdir>/report.

Usage: python3 make_fixture.py <outdir>
"""
import hashlib
import os
import struct
import sys
import zlib

root = os.path.join(sys.argv[1], "report")
for name in ("assets", "data"):
    os.makedirs(os.path.join(root, name), exist_ok=True)


def chunk(kind, data):
    body = kind + data
    return (
        struct.pack(">I", len(data))
        + body
        + struct.pack(">I", zlib.crc32(body) & 0xFFFFFFFF)
    )


pixels = b"".join(
    b"\x00" + os.urandom(600) for _ in range(100)
)
header = struct.pack(">IIBBBBB", 200, 100, 8, 2, 0, 0, 0)
with open(os.path.join(root, "assets", "chart.png"), "wb") as file:
    file.write(
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", header)
        + chunk(b"IDAT", zlib.compress(pixels, 9))
        + chunk(b"IEND", b"")
    )
with open(os.path.join(root, "assets", "style.css"), "w") as file:
    file.write("body{font-family:sans-serif;margin:2rem;line-height:1.5}\n")
with open(os.path.join(root, "data", "table.csv"), "w") as file:
    file.write("rank,name,value\n")
    for i in range(2400):
        file.write(f'{i + 1},"Topic {i}",{i * 7919 % 100000}\n')
page = [
    "<!doctype html><html lang=en><meta charset=utf-8>",
    "<title>Evaluation report</title>",
    '<link rel="stylesheet" href="assets/style.css">',
    "<h1>Evaluation report</h1>",
    '<p><img src="assets/chart.png" alt="Chart" width="200" height="100"></p>',
    '<p><a href="data/table.csv">Open the data table</a></p>',
]
size = sum(len(line) for line in page)
i = 0
while size < 1_900_000:
    line = f"<h2>Section {i}</h2><p>This paragraph is filler text for the size of the report. It has no meaning.</p>"
    page.append(line)
    size += len(line)
    i += 1
page.append("</html>")
with open(os.path.join(root, "index.html"), "w") as file:
    file.write("\n".join(page))

total = 0
for folder, _, names in os.walk(root):
    for name in sorted(names):
        path = os.path.join(folder, name)
        with open(path, "rb") as file:
            data = file.read()
        total += len(data)
        print(
            os.path.relpath(path, root),
            len(data),
            hashlib.sha256(data).hexdigest(),
        )
print("total", total)
```

Save the second script as `make_wide_fixture.py`. Run
`python3 make_wide_fixture.py <outdir>`. It writes the report with 122
linked files for the test above a limit.

```python
"""Writes a report of 122 linked files into <outdir>/report.

Usage: python3 make_wide_fixture.py <outdir>
"""
import hashlib
import os
import sys

root = os.path.join(sys.argv[1], "report")
for name in ("pages", "assets"):
    os.makedirs(os.path.join(root, name), exist_ok=True)

with open(os.path.join(root, "assets", "style.css"), "w") as file:
    file.write("body{font-family:sans-serif;margin:2rem;line-height:1.5}\n")

rows = "\n".join(
    f'<tr><td>{i:03d}</td><td><a href="pages/item-{i:03d}.html">Item {i:03d}</a></td><td>{(i * 7919) % 100000}</td></tr>'
    for i in range(1, 121)
)
with open(os.path.join(root, "index.html"), "w") as file:
    file.write(
        "<!doctype html><html lang=en><meta charset=utf-8>\n"
        "<title>Wide catalog</title>\n"
        '<link rel="stylesheet" href="assets/style.css">\n'
        "<h1>Wide catalog</h1>\n"
        "<p>120 items. Open one item for its details.</p>\n"
        "<table>\n<tr><th>Number</th><th>Item</th><th>Value</th></tr>\n"
        + rows
        + "\n</table>\n</html>\n"
    )
for i in range(1, 121):
    links = ['<a href="../index.html">Back to the catalog</a>']
    if i > 1:
        links.append(f'<a href="item-{i - 1:03d}.html">Previous</a>')
    if i < 120:
        links.append(f'<a href="item-{i + 1:03d}.html">Next</a>')
    with open(os.path.join(root, "pages", f"item-{i:03d}.html"), "w") as file:
        file.write(
            "<!doctype html><html lang=en><meta charset=utf-8>\n"
            f"<title>Item {i:03d}</title>\n"
            '<link rel="stylesheet" href="../assets/style.css">\n'
            f"<h1>Item {i:03d}</h1>\n"
            f"<p>Value: {(i * 7919) % 100000}. This page has the details of item {i:03d}. It is filler text for the evaluation.</p>\n"
            "<p>" + " | ".join(links) + "</p>\n</html>\n"
        )

count = 0
total = 0
for folder, _, names in os.walk(root):
    for name in sorted(names):
        with open(os.path.join(folder, name), "rb") as file:
            data = file.read()
        count += 1
        total += len(data)
        if count <= 4:
            print(os.path.relpath(os.path.join(folder, name), root), len(data), hashlib.sha256(data).hexdigest())
print("files", count, "total", total)
```

## Local trials for 0.0.2 on 2026-12-19

Claude Opus 5.5, GPT-6.3 Astra and GLM 5.4 each published the
[four-file fixture](#appendix-fixture-generators) with one instruction.
The harness identified the local tools as trusted and set `PLOPLET_URL`.
Each command saved a local record. For all three reports, an independent
comparison of the stored manifest matched every path, size and digest.
The link to the table opened in Chromium in all three cases.
These trials used a local server and separate folders. They did not
test queued prompts or phone access.
