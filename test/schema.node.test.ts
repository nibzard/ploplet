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

test("ownership migration keeps rows anonymous and drops the version ceiling", () => {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  for (const file of [
    "0001_publish",
    "0002_links",
    "0003_uploads",
    "0004_extend",
    "0005_versions",
  ])
    db.exec(readFileSync(`migrations/${file}.sql`, "utf8"));
  db.exec("INSERT INTO plops VALUES ('a','hash',5,'slug',10)");
  db.exec("INSERT INTO plops VALUES ('b','hash',5,'bare',7)");
  db.exec(
    "INSERT INTO plop_versions VALUES ('a',1,'t','e','[]','r1',20),('a',2,'t','e','[]','r2',30)",
  );
  db.exec(readFileSync("migrations/0008_ownership.sql", "utf8"));
  // `updated` is the time of the newest version, or else the creation.
  expect(db.prepare("SELECT * FROM plops ORDER BY id").all()).toEqual([
    {
      id: "a",
      write_hash: "hash",
      expires: 5,
      slug: "slug",
      created: 10,
      owner: null,
      permanent: 0,
      updated: 30,
      lock: null,
      grants: "[]",
      claim: null,
      claim_until: null,
      hold: null,
    },
    expect.objectContaining({ id: "b", updated: 7, permanent: 0 }),
  ]);
  expect(
    db
      .prepare("SELECT version, committed FROM plop_versions ORDER BY version")
      .all(),
  ).toEqual([
    { version: 1, committed: 20 },
    { version: 2, committed: 30 },
  ]);
  // The application counts the versions that a Plop keeps, so the table
  // no longer caps their numbers.
  expect(() =>
    db.exec("INSERT INTO plop_versions VALUES ('a',50,'t','e','[]','r50',40)"),
  ).not.toThrow();
  // The rebuilt table still deletes with its Plop.
  db.exec("DELETE FROM plops");
  expect(db.prepare("SELECT * FROM plop_versions").all()).toEqual([]);
  db.close();
});
