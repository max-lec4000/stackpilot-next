import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { checkStateSchema, CODE_SCHEMA } from "./state-schema.js";

test("Zustandsformat: eintragen, gleich, Umstellung mit Kopie, neuere Daten blockieren", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "sp-schema-"));
  try {
    assert.equal(Number.isInteger(CODE_SCHEMA), true);
    const sub = path.join(dir, "neu");
    assert.equal(checkStateSchema(sub, { code: 1 }).status, "recorded", "frischer Ordner wird angelegt");
    assert.equal(checkStateSchema(sub, { code: 1 }).status, "ok");
    writeFileSync(path.join(sub, "state.sqlite"), "db");
    const ran = [];
    const r = checkStateSchema(sub, { code: 3, migrations: { 1: () => ran.push(1), 2: () => ran.push(2) } });
    assert.deepEqual([r.status, r.from, ran], ["migrated", 1, [1, 2]]);
    assert.equal(readFileSync(path.join(sub, "state.sqlite.vor-format-3"), "utf8"), "db");
    assert.equal(JSON.parse(readFileSync(path.join(sub, "state-schema.json"), "utf8")).schema, 3);
    assert.throws(() => checkStateSchema(sub, { code: 2 }), (e) => e.code === "SCHEMA_NEWER" && /neueren StackPilot-Version/.test(e.message));
    assert.throws(() => checkStateSchema(sub, { code: 4 }), /Keine Umstellung/);
    assert.equal(existsSync(path.join(sub, "state.sqlite.vor-format-4")), false, "ohne Umstellung keine Kopie");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
