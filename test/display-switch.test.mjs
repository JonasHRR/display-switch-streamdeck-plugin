import assert from "node:assert/strict";
import { test } from "node:test";
import { keyImage, monitorBadge } from "../com.displayswitch.monitors.sdPlugin/bin/key-image.mjs";
import { planSwitch } from "../com.displayswitch.monitors.sdPlugin/bin/layout.mjs";
import { applySwitch } from "../com.displayswitch.monitors.sdPlugin/bin/switch-state.mjs";

const monitor = (Id, X, Width, Height) => ({ Id, X, Y: 0, Width, Height, Active: true });
const a = monitor("A", 0, 1920, 1080);
const b = monitor("B", 1920, 2560, 1440);
const c = monitor("C", -1920, 1920, 1080);
const monitors = [a, b, c];
const empty = { version: 1, layout: [], off: [] };
const inactive = (display) => ({ ...display, Active: false, X: 0, Y: 0, Width: 3840, Height: 2160 });
const rectangles = (displays) => Object.fromEntries(displays.map(({ Id, X, Y, Width, Height }) =>
    [Id, { X, Y, Width, Height }]));

function assertLayout(desired) {
    assert.equal(desired.filter(({ X, Y }) => X === 0 && Y === 0).length, 1);
    for (const [index, first] of desired.entries()) {
        for (const second of desired.slice(index + 1)) {
            const disjoint = first.X + first.Width <= second.X || second.X + second.Width <= first.X ||
                first.Y + first.Height <= second.Y || second.Y + second.Height <= first.Y;
            assert.ok(disjoint, `${first.Id} and ${second.Id} overlap`);
        }
    }
}

function plan(inventory, ids, state, mode) {
    const result = planSwitch(inventory, ids, state, mode);
    assert.ok(result);
    assertLayout(result.desired);
    return result;
}

test("Off preserves the other positions and saves only the switched-off monitor", () => {
    const result = plan(monitors, ["B"], empty, "off");
    assert.deepEqual(rectangles(result.desired), rectangles([a, c]));
    assert.deepEqual(result.state.off, ["B"]);
});

test("On restores the saved position and size instead of the inactive preferred mode", () => {
    const off = plan(monitors, ["B"], empty, "off");
    const on = plan([a, inactive(b), c], ["B"], off.state, "on");
    assert.deepEqual(rectangles(on.desired), rectangles(monitors));
    assert.deepEqual(on.state.off, []);
});

test("Toggle turns off a fully active selection and turns on a mixed selection", () => {
    const allOn = plan(monitors, ["B", "C"], empty);
    assert.deepEqual(rectangles(allOn.desired), rectangles([a]));
    const oneOff = plan(monitors, ["B"], empty, "off");
    const mixed = plan([a, inactive(b), c], ["B", "C"], oneOff.state);
    assert.deepEqual(rectangles(mixed.desired), rectangles(monitors));
    assert.deepEqual(mixed.state.off, []);
});

test("Turning off the primary monitor makes a remaining monitor primary", () => {
    const result = plan(monitors, ["A"], empty, "off");
    assert.deepEqual(result.desired.map((display) => display.Id), ["B", "C"]);
    assert.equal(result.desired[0].X, 0);
    assert.equal(result.desired[0].Y, 0);
});

test("The last active monitor stays on", () => {
    assert.throws(() => planSwitch(monitors, ["A", "B", "C"], empty, "off"), /Leave at least one monitor on\./);
});

test("Overlapping active monitors must be set to Extend before switching", () => {
    assert.throws(() => planSwitch([a, { ...b, X: 0 }, c], ["B"], empty, "off"), /Set your monitors to Extend/);
});

test("A missing selected monitor is reported before changing the layout", () => {
    assert.throws(() => planSwitch(monitors, ["D"], empty), /aren't connected right now/);
});

test("A monitor far from the saved desktop docks at a reachable edge", () => {
    const farAway = { ...b, X: 10000 };
    const result = plan([a, inactive(b), c], ["B"], { layout: [a, farAway, c], off: ["B"] }, "on");
    assert.equal(result.desired.find((display) => display.Id === "B").X, a.Width);
});

test("Stale off entries for active monitors are dropped on the next switch", () => {
    const result = plan(monitors, ["B"], { ...empty, off: ["A", "C"] }, "off");
    assert.deepEqual(result.state.off, ["B"]);
});

test("On and Off are no-ops when the selection already has the requested state", () => {
    assert.equal(planSwitch(monitors, ["A"], empty, "on"), null);
    assert.equal(planSwitch([a, inactive(b), c], ["B"], empty, "off"), null);
});

test("A successful switch replaces the recovery state with the final state", async () => {
    const before = plan(monitors, ["B"], empty, "off").state;
    const planned = plan([a, inactive(b), c], ["B"], before, "on");
    const files = [];
    await applySwitch(before, planned, (desired) => {
        assert.deepEqual(files[0], { ...planned.state, off: ["B"] });
        assert.deepEqual(desired, planned.desired);
    }, (state) => files.push(state));
    assert.deepEqual(files.at(-1), planned.state);
});

test("A failed switch with confirmed rollback restores the entire prior state", async () => {
    const planned = plan(monitors, ["B"], empty, "off");
    const writes = [];
    const failure = new Error("Windows rejected the layout");
    await assert.rejects(applySwitch(empty, planned, () => { throw failure; }, (state) => writes.push(state)),
        (error) => error === failure);
    assert.deepEqual(writes, [planned.state, empty]);
});

test("An uncertain switch leaves the recovery layout on disk", async () => {
    const planned = plan(monitors, ["B"], empty, "off");
    const writes = [];
    const failure = Object.assign(new Error("Windows couldn't roll back"), { layoutUncertain: true });
    await assert.rejects(applySwitch(empty, planned, () => { throw failure; }, (state) => writes.push(state)),
        (error) => error === failure);
    assert.deepEqual(writes, [planned.state]);
});

test("A failed final write keeps the recovery state after Windows applied the switch", async () => {
    const before = plan(monitors, ["B"], empty, "off").state;
    const planned = plan([a, inactive(b), c], ["B"], before, "on");
    const writes = [];
    await assert.rejects(applySwitch(before, planned, () => {}, (state) => {
        if (state === planned.state) throw new Error("Disk unavailable");
        writes.push(state);
    }), /Disk unavailable/);
    assert.deepEqual(writes, [{ ...planned.state, off: ["B"] }]);
});

test("A key badge shows the chosen numbers in order and a question mark for an unknown monitor", () => {
    const numbers = new Map([["A", "1"], ["B", "4"], ["C", "2"]]);
    assert.equal(monitorBadge(["B"], numbers), "4");
    assert.equal(monitorBadge(["B", "C", "A"], numbers), "1·2·4");
    numbers.set("D", "3");
    assert.equal(monitorBadge(["D", "B", "C", "A"], numbers), "1·2·3·4");
    assert.equal(monitorBadge(["C", "E"], numbers), "2·?");
    assert.equal(monitorBadge([], numbers), "");
});

test("Both key states render the same badge in the top-left and clearing it resets the image", () => {
    const svg = (state) => Buffer.from(keyImage(state, "1·4").split(",")[1], "base64").toString("utf8");
    assert.match(svg(0), /<text x="7" y="12"[^>]*>1·4<\/text>/);
    assert.match(svg(1), /<text x="7" y="12"[^>]*>1·4<\/text>/);
    assert.notEqual(svg(0), svg(1));
    assert.equal(keyImage(0, ""), undefined);
});
