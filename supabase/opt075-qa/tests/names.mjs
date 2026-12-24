import assert from "node:assert/strict";

const migration = "../migrations/019_discord_webhook_name.sql";
const table = "public.discord_webhooks";
const seed = "INSERT INTO public.discord_webhooks(url,event_type) VALUES ('https://example.invalid','custom')";
const alert = /Webhook settings require discord_webhooks.name/;

export function verifyNames(query) {
  const sql = statement => query("-c", statement);
  const audit = () => query("-f", "audit.sql");
  const snapshot = () => sql("SELECT row_to_json(w) FROM public.discord_webhooks w ORDER BY id");
  assert.match(audit(), alert);
  sql(seed);
  const before = snapshot();
  query("-c", "BEGIN", "-f", migration, "-c", "ROLLBACK");
  assert.equal(snapshot(), before);
  assert.match(audit(), alert);

  sql("ALTER TABLE " + table + " ADD COLUMN name integer");
  assert.throws(() => query("-f", migration), /Expected writable/);
  assert.match(audit(), alert);
  sql("ALTER TABLE " + table + " DROP COLUMN name");
  sql("ALTER TABLE " + table + " ADD COLUMN updated_at text");
  assert.throws(() => query("-f", migration), /Expected writable discord_webhooks.updated_at/);
  assert.match(audit(), /discord_webhooks.updated_at/);
  assert.match(audit(), alert);
  sql("ALTER TABLE " + table + " DROP COLUMN updated_at");
  query("-f", migration);
  assert.doesNotMatch(audit(), /discord_webhooks.updated_at/);
  const { name, updated_at, ...original } = JSON.parse(snapshot());
  assert.equal(updated_at, null);
  assert.equal(name, "Webhook " + original.id);
  assert.deepEqual(original, JSON.parse(before));
  assert.doesNotMatch(audit(), alert);

  sql("ALTER TABLE " + table + " ALTER COLUMN name DROP NOT NULL");
  assert.match(audit(), alert);
  sql("UPDATE " + table + " SET name='ชื่อเดิม', updated_at='2020-01-01T00:00:00Z'");
  sql(seed);
  query("-f", migration);
  const repaired = snapshot();
  assert.equal(sql("SELECT count(*) FROM " + table + " WHERE name='ชื่อเดิม' AND updated_at='2020-01-01T00:00:00Z'"), "1");
  assert.equal(sql("SELECT count(*) FROM " + table + " WHERE name='Webhook ' || id::text"), "1");
  assert.throws(() => sql(seed), /not-null constraint/);
  query("-f", migration);
  assert.equal(snapshot(), repaired);
  assert.doesNotMatch(audit(), alert);
  sql("DELETE FROM " + table + " WHERE url='https://example.invalid'");
  console.log("PASS 019 rollback, type guard, backfill, named rows, nullability, replay");
}
