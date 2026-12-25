import assert from "node:assert/strict";
import test from "node:test";
import { directoryEntry } from "./team-directory";

test("directory keeps card data without serializing match histories", () => {
  const row = directoryEntry({
    id: "1",
    name: "Nürnberg",
    competitions: [],
    tablePosition: { points: 23, position: 5 },
    upcomingMatches: [],
    recentMatches: [],
  });
  assert.equal(row.tablePosition?.position, 5);
  assert.equal(row.hasNextMatch, false);
  assert.equal("recentMatches" in row, false);
});
