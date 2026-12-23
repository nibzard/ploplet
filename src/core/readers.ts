import { escape } from "./ui";

// Keep unusually deep or large documents in the plain text reader.
export function jsonTree(source: string) {
  let remaining = 2000;
  function branch(key: string, value: unknown, level: number): string {
    if (--remaining < 0 || level > 32) throw new RangeError();
    const label = key ? "<b>" + escape(key) + "</b> " : "";
    if (value === null || typeof value !== "object")
      return "<div>" + label + escape(JSON.stringify(value)) + "</div>";
    const entries = Object.entries(value);
    const count = Array.isArray(value)
      ? "[" + entries.length + "]"
      : "{" + entries.length + "}";
    return (
      "<details" +
      (level < 2 ? " open" : "") +
      "><summary>" +
      label +
      count +
      "</summary>" +
      entries
        .map(([name, item]) =>
          branch(JSON.stringify(name) + ":", item, level + 1),
        )
        .join("") +
      "</details>"
    );
  }
  try {
    return (
      '<section class="tree">' +
      branch("", JSON.parse(source), 0) +
      "</section>"
    );
  } catch {
    return null;
  }
}

/** A larger or uneven table returns null, and shows as plain text. */
export function csvTable(text: string, max = 5000) {
  // Some programs write semicolons or tabs. The first line decides.
  const first = text.slice(0, 10000).split(/\r?\n/, 1)[0];
  const comma = [",", ";", "\t"].reduce((best, sign) =>
    first.split(sign).length > first.split(best).length ? sign : best,
  );
  const rows: string[][] = [];
  let row: string[] = [],
    value = "",
    quoted = false,
    cells = 0;
  text = text.replace(/\r\n?/g, "\n");
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted && c === '"' && text[i + 1] === '"') {
      value += '"';
      i++;
    } else if (c === '"') quoted = !quoted;
    else if (!quoted && (c === comma || c === "\n")) {
      if (++cells > max) return null;
      row.push(value);
      value = "";
      if (c === "\n") {
        rows.push(row);
        row = [];
      }
    } else value += c;
  }
  if (quoted) return null;
  if (value || row.length) rows.push([...row, value]);
  const head = rows.shift();
  if (!head || rows.some((r) => r.length > head.length)) return null;
  for (const r of rows) while (r.length < head.length) r.push("");
  return (
    '<table class="csv"><thead><tr>' +
    head.map((c) => "<th><button>" + escape(c) + "</button></th>").join("") +
    "</tr></thead><tbody>" +
    rows
      .map(
        (r) =>
          "<tr>" +
          r.map((c) => "<td>" + escape(c) + "</td>").join("") +
          "</tr>",
      )
      .join("") +
    "</tbody></table><script>" +
    sortTable +
    "</script>"
  );
}
const sortTable = `
const table=document.querySelector('.csv'),body=table.tBodies[0];
const compare=new Intl.Collator(undefined,{numeric:true});
for(const button of table.querySelectorAll('button')){
 button.onclick=()=>{
  const header=button.parentElement,index=header.cellIndex;
  const desc=header.getAttribute('aria-sort')==='ascending';
  table.querySelector('[aria-sort]')?.removeAttribute('aria-sort');
  header.setAttribute('aria-sort',desc?'descending':'ascending');
  const rows=Array.from(body.rows).sort((a,b)=>(desc?-1:1)*compare.compare(a.cells[index].textContent,b.cells[index].textContent));
  body.replaceChildren(...rows);
 };
}
`;
