import { test, expect } from "vitest";
import Database from "better-sqlite3";
import { readFileSync } from "node:fs";
test("expiry removes version rows and enforces the version ceiling", () => {
  const db = new Database(":memory:");
  db.exec(readFileSync("migrations/0001_publish.sql", "utf8"));
  db.exec("INSERT INTO plops VALUES ('id','hash',1)");
  const add = db.prepare(
    "INSERT INTO plop_versions VALUES ('id',?,'title','a','[]',?)",
  );
  add.run(1, "a");
  expect(() => add.run(11, "b")).toThrow(/CHECK/);
  db.exec("DELETE FROM plops");
  expect(db.prepare("SELECT * FROM plop_versions").all()).toEqual([]);
  db.close();
});

test("link migration preserves existing rows and enforces unique links", () => {
  const db = new Database(":memory:");
  db.exec(readFileSync("migrations/0001_publish.sql", "utf8"));
  db.exec("INSERT INTO plops VALUES ('a','hash',1),('b','hash',2)");
  db.exec(readFileSync("migrations/0002_links.sql", "utf8"));
  expect(
    db.prepare("SELECT id FROM plops WHERE slug IS NULL ORDER BY id").all(),
  ).toEqual([{ id: "a" }, { id: "b" }]);
  db.exec("UPDATE plops SET slug='sample' WHERE id='a'");
  expect(() => db.exec("UPDATE plops SET slug='sample' WHERE id='b'")).toThrow(
    /UNIQUE/,
  );
  db.close();
});

test("extend migration dates existing Plops from their expiry", () => {
  const db = new Database(":memory:");
  for (const file of ["0001_publish", "0002_links", "0003_uploads"])
    db.exec(readFileSync(`migrations/${file}.sql`, "utf8"));
  db.exec(
    "INSERT INTO plops VALUES ('a','hash',259200001,'s'),('b','hash',0,'t')",
  );
  db.exec(readFileSync("migrations/0004_extend.sql", "utf8"));
  expect(db.prepare("SELECT id, created FROM plops ORDER BY id").all()).toEqual(
    [
      { id: "a", created: 1 },
      { id: "b", created: 0 },
    ],
  );
  db.close();
});
