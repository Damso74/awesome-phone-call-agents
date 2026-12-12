import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { validateReminderInput } from "./validate-reminder-input.mjs";

const reminder = {
  cadence: "daily",
  localTime: "09:00",
  timezone: "Europe/Paris",
  phoneNumber: "+12025550123",
  reminderMessage: "Water the plants.",
  clientAdapterId: "external-cron",
};

function runScript(name, input, ...args) {
  const script = fileURLToPath(new URL(name, import.meta.url));
  const result = spawnSync(process.execPath, [script, "--input", "-", ...args], {
    input,
    encoding: "utf8",
  });
  if (result.error) throw result.error;
  return result;
}

test("keeps the supplied timezone and defaults the late window to 30 minutes", () => {
  for (const timezone of ["UTC", "Europe/Paris", "America/Argentina/Buenos_Aires", "Etc/GMT+5"]) {
    const input = { ...reminder, timezone };
    const result = validateReminderInput(input);
    assert.deepEqual(result.errors, []);
    assert.equal(result.value.timezone, timezone);
    assert.equal(result.value.lateRunWindowMinutes, 30);
  }
});

test("rejects unknown zones, abbreviations and raw offsets", () => {
  for (const timezone of ["Europe/Not_A_City", "Etc/GMT+50", "EST", "+02:00"]) {
    const result = validateReminderInput({ ...reminder, timezone });
    assert.equal(result.ok, false, timezone);
    assert.equal(result.value, null);
    assert.match(result.errors[0], /timezone/);
  }
});

test("never coerces structured values into reminder text or a destination", () => {
  for (const [field, value] of Object.entries({ ...reminder, calleCommand: "calle" })) {
    for (const invalid of [[value], {}, true, 42, "   "]) {
      const result = validateReminderInput({ ...reminder, [field]: invalid });
      assert.equal(result.ok, false, field);
      assert.equal(result.value, null);
      assert.ok(result.errors.some((error) => error.includes(field)), field);
    }
  }
});

test("requires a JSON object and an integer late window within bounds", () => {
  for (const input of [null, [], "daily"]) {
    assert.equal(validateReminderInput(input).ok, false);
  }
  for (const lateRunWindowMinutes of [null, "30", 0, 1.5, 1441]) {
    assert.equal(validateReminderInput({ ...reminder, lateRunWindowMinutes }).ok, false);
  }
  for (const lateRunWindowMinutes of [1, 1440]) {
    assert.equal(validateReminderInput({ ...reminder, lateRunWindowMinutes }).ok, true);
  }
});

test("a JSON help field cannot skip validation", () => {
  const result = runScript("validate-reminder-input.mjs", '{"help":true}');
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.equal(JSON.parse(result.stderr).ok, false);
});

test("the CLI rejects a non-object input before merging overrides", () => {
  const result = runScript("validate-reminder-input.mjs", "null", "--timezone", "UTC");
  assert.equal(result.status, 2);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /JSON object/);
});

test("malformed JSON errors do not echo private reminder text", () => {
  const result = runScript("validate-reminder-input.mjs", '{"reminderMessage":private-example}');
  assert.equal(result.status, 2);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /Invalid JSON/);
  assert.doesNotMatch(result.stderr, /private/);
});

test("the renderer emits no prompt or destination for an unknown zone", () => {
  const input = JSON.stringify({ ...reminder, timezone: "Europe/Not_A_City" });
  const result = runScript("render-runtime-prompt.mjs", input);
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /timezone/);
  assert.ok(!result.stderr.includes(reminder.phoneNumber));
});

test("the renderer still applies explicit CLI overrides to a valid reminder", () => {
  const result = runScript("render-runtime-prompt.mjs", JSON.stringify(reminder), "--timezone", "UTC");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Timezone: UTC/);
  assert.match(result.stdout, /Late-run window: 30 minutes/);
  assert.ok(result.stdout.includes(reminder.reminderMessage));
});
