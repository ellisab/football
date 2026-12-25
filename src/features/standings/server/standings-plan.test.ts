import assert from "node:assert/strict";
import test from "node:test";
import { planStandings } from "./standings-plan";

const now = Date.parse("2026-12-25T13:00:00Z");
const fixture = (minutes: number, matchIsFinished = false) => ({
  matchDateTimeUTC: new Date(now + minutes * 60_000).toISOString(),
  matchIsFinished,
});
test("idle standings check at ten minutes or at the pre-match window", () => {
  assert.equal(
    planStandings([fixture(90)], "bl1", 2026, now).nextCheck,
    now + 600000,
  );
  assert.equal(
    planStandings([fixture(32)], "bl1", 2026, now).nextCheck,
    now + 120000,
  );
});
test("empty, ambiguous, overdue, active and recently finished games stay on 45s", () => {
  for (const matches of [
    [],
    [{}],
    [fixture(-450)],
    [fixture(30)],
    [fixture(-111, true)],
  ]) {
    assert.equal(
      planStandings(matches, "bl1", 2025, now).nextCheck,
      now + 45000,
    );
  }
});
test("only settled past seasons stop, with an extra year for Nations League", () => {
  const past = [fixture(-1440, true)];
  assert.equal(planStandings(past, "bl1", 2025, now).nextCheck, null);
  assert.equal(planStandings(past, "nla", 2025, now).mode, "idle");
  assert.equal(planStandings(past, "bl1", 2026, now).mode, "idle");
});
