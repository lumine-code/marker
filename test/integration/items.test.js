const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { classNameFor, itemsEqual, mergeItems, normalizeItems } = require("../../lib/items");

describe("items", () => {
  it("joins adjacent rows sharing a class and position", () => {
    const merged = mergeItems([{ row: 3 }, { row: 1 }, { row: 2 }, { row: 7 }]);
    assert.deepEqual(merged, [{ row: 1, end: 3 }, { row: 7 }]);
  });

  it("keeps ranges with different classes apart", () => {
    const merged = mergeItems([
      { row: 1, cls: "added" },
      { row: 2, cls: "removed" },
    ]);
    assert.equal(merged.length, 2);
  });

  it("keeps ranges in different positions apart", () => {
    const merged = mergeItems([
      { row: 1, position: "left" },
      { row: 2, position: "right" },
    ]);
    assert.equal(merged.length, 2);
  });

  // Providers are told they may hand back a cached array, so the pipeline has
  // to own its copies before merging rewrites their ends.
  it("never mutates what the provider returned", () => {
    const provided = [{ row: 1 }, { row: 2 }];
    normalizeItems(provided, { name: "spec", merge: true });
    assert.deepEqual(provided, [{ row: 1 }, { row: 2 }]);
  });

  // The threshold hides at draw time, per renderer. Emptying here would throw
  // away the items every renderer below its own scaled limit still wants.
  it("ignores the threshold entirely", () => {
    lumine.config.set("marker.specThreshold", 2);
    const props = { name: "spec", threshold: "marker.specThreshold" };
    assert.equal(normalizeItems([{ row: 1 }, { row: 2 }, { row: 3 }], props).length, 3);
  });

  it("composes the layer, position and item classes", () => {
    assert.equal(classNameFor({ name: "git-chunk" }, {}), "marker marker-git-chunk");
    assert.equal(
      classNameFor({ name: "git-chunk", position: "right" }, { cls: "added" }),
      "marker marker-git-chunk right added",
    );
    // The item's own position wins over the layer default.
    assert.equal(
      classNameFor({ name: "git-chunk", position: "right" }, { position: "full" }),
      "marker marker-git-chunk full",
    );
  });

  describe("itemsEqual", () => {
    it("matches on the four contract fields regardless of object identity", () => {
      assert.equal(itemsEqual([], []), true);
      assert.equal(
        itemsEqual(
          [{ row: 1, end: 2, cls: "a", position: "left" }],
          [{ row: 1, end: 2, cls: "a", position: "left" }],
        ),
        true,
      );
    });

    it("differs on any field, on length, and on order", () => {
      assert.equal(itemsEqual([{ row: 1 }], [{ row: 2 }]), false);
      assert.equal(itemsEqual([{ row: 1 }], [{ row: 1, end: 3 }]), false);
      assert.equal(itemsEqual([{ row: 1 }], [{ row: 1, cls: "x" }]), false);
      assert.equal(itemsEqual([{ row: 1 }], [{ row: 1, position: "full" }]), false);
      assert.equal(itemsEqual([{ row: 1 }], [{ row: 1 }, { row: 2 }]), false);
      assert.equal(itemsEqual([{ row: 1 }, { row: 2 }], [{ row: 2 }, { row: 1 }]), false);
    });
  });
});
