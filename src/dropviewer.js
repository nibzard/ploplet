// ABOUTME: Runs in the browser on /markdown-viewer and /csv-viewer. Shows a
// ABOUTME: dropped file on the device, and uploads it only for a link.
import { decodeText, readerPage } from "./core/preview";

const $ = (id) => document.getElementById(id);
const drop = $("drop");
const { accent, max } = drop.dataset;
const { nonce } = document.querySelector("script[nonce]");
const storageKey = `ploplet:drop:${location.pathname}`;
// The reader page is one string, so the browser needs a limit.
const viewBytes = 20 * 1024 * 1024;
const cells = 100000;

/** The open file: { name, bytes, key }. */
let open;
/** The published file: { id, write_token, url, name }. */
let made;

const saveMade = (value) => {
  made = value;
  try {
    if (value) sessionStorage.setItem(storageKey, JSON.stringify(value));
    else sessionStorage.removeItem(storageKey);
  } catch {
    // Private browsing or blocked storage: keep the token in memory only.
  }
};

const say = (text) => ($("drop-state").textContent = text);
const count = (event) =>
  navigator.sendBeacon(
    "/v1/count",
    new Blob([JSON.stringify({ event, page: location.pathname })], {
      type: "application/json",
    }),
  );

const themeMsg = () => {
  const theme = document.documentElement.dataset.theme || "dark";
  const resolved =
    theme === "light" ||
    (theme === "system" && matchMedia("(prefers-color-scheme:light)").matches)
      ? "light"
      : "dark";
  return { type: "letware:theme", theme, resolved };
};
const syncFrameTheme = () => {
  try {
    $("drop-frame")?.contentWindow?.postMessage(themeMsg(), "*");
  } catch {
    // Ignore frames that are not ready yet.
  }
};
addEventListener("letware:theme", syncFrameTheme);
addEventListener("message", (event) => {
  if (
    event.data?.type === "letware:theme-request" &&
    event.source === $("drop-frame")?.contentWindow
  )
    syncFrameTheme();
});
$("drop-frame")?.addEventListener("load", syncFrameTheme);

async function show(file) {
  const ext = file.name.match(/\.(md|markdown|csv)$/i)?.[1].toLowerCase();
  if (!ext) return say("This page opens .md and .csv files.");
  if (file.size > viewBytes) return say("This file is larger than 20 MiB.");
  const bytes = await file.arrayBuffer();
  const page = readerPage(decodeText(bytes), ext, accent, cells);
  // The reader escapes the file, so the only scripts are theme sync and table sort.
  // The frame has its own origin and no network.
  $("drop-frame").srcdoc = page.replaceAll(
    "<script>",
    () => `<script nonce="${nonce}">`,
  );
  open = {
    // The server refuses these signs in a path.
    name: file.name.replace(/[\\/?#%\p{Cc}\p{Cf}]/gu, "-").slice(-200),
    bytes,
    key: crypto.randomUUID(),
  };
  saveMade(undefined);
  $("drop-name").textContent = file.name;
  $("drop-view").hidden = false;
  $("drop-link").hidden = true;
  const small = file.size <= Number(max);
  $("drop-get").hidden = !small;
  $("drop-get").disabled = false;
  say(
    small
      ? "Only you see this file. It is not uploaded."
      : "Only you see this file. A link needs a file of 1 MiB or less.",
  );
  // The state stays on screen: it says who can see the file.
  $("drop-state").scrollIntoView({ block: "start" });
  count("open");
}

async function send(path, body) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error("The server returned an unexpected response.");
  }
  if (!response.ok)
    throw new Error(`${data.message ?? "Request failed."} ${data.next_action ?? ""}`.trim());
  return data;
}

async function getLink() {
  const file = open;
  $("drop-get").disabled = true;
  say("Uploading…");
  try {
    const digest = await crypto.subtle.digest("SHA-256", file.bytes);
    const sha256 = Array.from(new Uint8Array(digest), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
    const request = {
      files: { [file.name]: { sha256, size: file.bytes.byteLength } },
      entry: file.name,
      retry_key: file.key,
    };
    let data = await send("/v1/publish", request);
    if (data.status === "pending") {
      for (const { url } of data.uploads) {
        const put = await fetch(url, { method: "PUT", body: file.bytes });
        if (!put.ok) throw new Error("The upload failed.");
      }
      data = await send("/v1/publish", request);
    }
    if (data.status !== "ready") throw new Error("The upload failed.");
    // The reader opened another file during the upload: delete the orphan now.
    if (file !== open) {
      if (data.id && data.write_token)
        send("/v1/delete", { id: data.id, write_token: data.write_token }).catch(
          () => {},
        );
      return;
    }
    saveMade({
      id: data.id,
      write_token: data.write_token,
      url: data.url,
      name: file.name,
    });
    $("drop-url").href = $("drop-url").textContent = data.url;
    $("drop-copy").dataset.copy = data.url;
    $("drop-get").hidden = true;
    $("drop-link").hidden = false;
    say("Your link is ready. Anyone with it can read the file for 72 hours.");
  } catch (error) {
    if (file !== open) return;
    $("drop-get").disabled = false;
    say(`No link. ${error.message}`);
  }
}

async function removeLink() {
  try {
    const { id, write_token } = made;
    await send("/v1/delete", { id, write_token });
    saveMade(undefined);
    if (open) open.key = crypto.randomUUID();
    $("drop-link").hidden = true;
    $("drop-get").hidden = !open;
    $("drop-get").disabled = false;
    say("The link and the uploaded file are gone.");
  } catch (error) {
    say(`The link is still there. ${error.message}`);
  }
}

try {
  const saved = JSON.parse(sessionStorage.getItem(storageKey) || "null");
  if (saved?.id && saved?.write_token && saved?.url) {
    made = saved;
    $("drop-name").textContent = saved.name || "Published file";
    $("drop-url").href = $("drop-url").textContent = saved.url;
    $("drop-copy").dataset.copy = saved.url;
    $("drop-view").hidden = false;
    $("drop-get").hidden = true;
    $("drop-link").hidden = false;
    say("Your link is still active. You can copy or delete it here.");
  }
} catch {
  // Ignore unavailable or malformed sessionStorage.
}

const take = (file) =>
  file && show(file).catch(() => say("The browser cannot read this file."));
$("drop-file").addEventListener("change", (event) => {
  take(event.target.files[0]);
  // The same file can then open again.
  event.target.value = "";
});
// A file that misses the box must not replace the page.
addEventListener("dragover", (event) => {
  event.preventDefault();
  drop.classList.add("over");
});
addEventListener("dragleave", (event) => {
  if (!event.relatedTarget) drop.classList.remove("over");
});
addEventListener("drop", (event) => {
  event.preventDefault();
  drop.classList.remove("over");
  take(event.dataTransfer.files[0]);
});
$("drop-get").addEventListener("click", getLink);
$("drop-delete").addEventListener("click", removeLink);
