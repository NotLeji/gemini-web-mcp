import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ReadBudget } from "./read-budget.js";

describe("ReadBudget", () => {
  it("tracks rolling character totals, soft/hard thresholds, and window expiration", () => {
    let now = 1_000;
    const budget = new ReadBudget({
      windowMs: 120_000,
      softChars: 100,
      hardChars: 200,
      now: () => now,
    });

    assert.equal(budget.used(), 0);
    assert.equal(budget.overSoft(), false);
    assert.equal(budget.overHard(), false);

    budget.record(60);
    assert.equal(budget.used(), 60);
    assert.equal(budget.overSoft(), false);

    now += 30_000;
    budget.record(50);
    assert.equal(budget.used(), 110);
    assert.equal(budget.overSoft(), true);
    assert.equal(budget.overHard(), false);
    assert.match(budget.formatSoftWarning(), /110/);

    now += 30_000;
    budget.record(100);
    assert.equal(budget.used(), 210);
    assert.equal(budget.overHard(), true);

    // Advance past first entry (t=1_000 expires once now > 121_000)
    now = 125_000;
    assert.equal(budget.used(), 150);
    assert.equal(budget.overSoft(), true);
    assert.equal(budget.overHard(), false);

    // Advance past all entries
    now = 300_000;
    assert.equal(budget.used(), 0);
    assert.equal(budget.overSoft(), false);
  });
});
