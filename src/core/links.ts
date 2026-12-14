// Reviewed subset of Fenrin 0.2.1, --config japanese --seed 42 1000.
const names = [
  "asota",
  "rayuka",
  "yuwato",
  "nuroka",
  "kinato",
  "yoruse",
  "komeha",
  "hikuna",
  "kunoka",
  "soteyo",
  "kojida",
  "homaro",
  "makiya",
  "biroya",
  "musami",
  "oneko",
  "niyaro",
  "saguma",
  "kutoma",
  "sunaki",
  "rakoya",
  "seriza",
  "kumoka",
  "pakiro",
  "tagoya",
  "kemuji",
  "kayuga",
  "fumoki",
  "noramo",
  "riwako",
  "soyani",
  "miyuma",
];

export function newSlug() {
  const name =
    names[crypto.getRandomValues(new Uint8Array(1))[0] % names.length];
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const token = btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
  return name + "-" + token;
}

export function viewerPath(id: string, slug: string | null) {
  return slug ? "/" + slug : "/p/" + id;
}
