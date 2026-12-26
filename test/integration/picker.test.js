const { describe, beforeEach, it } = require("node:test");
const assert = require("node:assert/strict");
describe("marker layer picker", () => {
  // Processing fixtures use a real grammar; None deliberately disables this package.
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-text");
  });

  let mainModule, picker, workspaceElement;

  beforeEach(async () => {
    workspaceElement = lumine.views.getView(lumine.workspace);
    globalThis.attachToDOM(workspaceElement);
    mainModule = (await lumine.packages.activatePackage("marker")).mainModule;
    mainModule.cursors.destroy();
    lumine.commands.dispatch(workspaceElement, "marker:toggle-focus");
    picker = mainModule.picker;
  });

  it("owns one picker without an overview renderer", () => {
    assert.equal(picker.selectListHost.isVisible(), true);
    lumine.commands.dispatch(workspaceElement, "marker:toggle-focus");
    assert.equal(picker.selectListHost.isVisible(), false);
    lumine.commands.dispatch(workspaceElement, "marker:toggle-focus");
    assert.equal(mainModule.picker, picker);
    assert.equal(picker.selectListHost.isVisible(), true);
    assert.equal(mainModule.provideMarkerRegistry().createPicker, undefined);
  });

  it("keeps disabled providers listed and toggles their own enable setting", () => {
    lumine.config.set("marker.specPickerEnabled", false);
    mainModule.consumeMarkerLayer({
      name: "layer1",
      enabled: "marker.specPickerEnabled",
      getItems: () => [],
    });
    assert.deepEqual(
      picker.items().map((item) => item.name),
      ["layer1"],
    );
    assert.equal(picker.isEnabled({ name: "layer1" }), false);
    picker.toggle({ name: "layer1" });
    assert.equal(lumine.config.get("marker.specPickerEnabled"), true);
    assert.equal(picker.isEnabled({ name: "layer1" }), true);
    picker.toggle({ name: "layer1" });
    assert.equal(lumine.config.get("marker.specPickerEnabled"), false);
    assert.deepEqual(
      picker.items().map((item) => item.name),
      ["layer1"],
    );
  });

  it("updates the open list when a provider arrives or retires", () => {
    const registration = mainModule.consumeMarkerLayer({ name: "layer1", getItems: () => [] });
    assert.deepEqual(
      picker.selectList.getItems().map((item) => item.name),
      ["layer1"],
    );
    registration.dispose();
    assert.deepEqual(picker.selectList.getItems(), []);
  });

  it("toggles one shared layer for every attached map", async () => {
    mainModule.consumeMarkerLayer({ name: "layer1", getItems: () => [{ row: 1 }] });
    const editor = await lumine.workspace.open();
    const service = mainModule.provideMarkerRegistry();
    const firstMap = service.attach(editor);
    const secondMap = service.attach(editor);
    const oldLayer = firstMap.layerFor("layer1");
    picker.toggle({ name: "layer1" });
    assert.deepEqual(lumine.config.get("marker.disabledLayers"), ["layer1"]);
    assert.equal(firstMap.layerFor("layer1"), undefined);
    assert.equal(secondMap.layerFor("layer1"), undefined);
    picker.toggle({ name: "layer1" });
    assert.notEqual(firstMap.layerFor("layer1"), oldLayer);
    assert.equal(firstMap.layerFor("layer1"), secondMap.layerFor("layer1"));
    firstMap.dispose();
    secondMap.dispose();
  });

  it("keeps the selection and window open after its primary action", async () => {
    mainModule.consumeMarkerLayer({ name: "layer1", getItems: () => [] });
    await picker.selectList.selectItemById("layer1");
    await picker.selectList.confirmSelection();
    assert.deepEqual(lumine.config.get("marker.disabledLayers"), ["layer1"]);
    assert.equal(picker.selectList.getSelectedItemId(), "layer1");
    assert.equal(picker.selectListHost.isVisible(), true);
    assert.equal(picker.selectList.supportsKeepOpen(), false);
    assert.ok(
      !picker.selectList
        .getAvailableActions()
        .map(({ command }) => command)
        .includes("select-list:toggle-keep-open"),
    );
    await picker.selectList.confirmSelection();
    assert.deepEqual(lumine.config.get("marker.disabledLayers"), []);
    assert.equal(picker.selectListHost.isVisible(), true);
  });

  it("destroys the picker when marker deactivates", async (t) => {
    t.mock.method(picker, "destroy");
    await lumine.packages.deactivatePackage("marker");
    assert.equal(picker.destroy.mock.callCount(), 1);
    assert.equal(workspaceElement.querySelector(".marker-view"), null);
    assert.doesNotThrow(() => picker.toggleFocus());
    assert.equal(picker.toggle({ name: "cursors" }), false);
  });
});
