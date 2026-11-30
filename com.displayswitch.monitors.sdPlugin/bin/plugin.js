import { spawn } from "node:child_process";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";
import { normalizeMode, planSwitch } from "./layout.mjs";

const helperPath = fileURLToPath(new URL("./display-config.exe", import.meta.url));
const dataPath = join(process.env.LOCALAPPDATA, "DisplaySwitchStreamDeck");
const layoutPath = join(dataPath, "layout.json");
const actions = new Map();
const inspectors = new Set();
let tasks = Promise.resolve();
let progress = false;

function native(command, input) {
    return new Promise((resolve, reject) => {
        const child = spawn(helperPath, [command], { windowsHide: true });
        let output = "";
        let error = "";
        child.stdout.setEncoding("utf8").on("data", (chunk) => { output += chunk; });
        child.stderr.setEncoding("utf8").on("data", (chunk) => { error += chunk; });
        child.stdin.on("error", () => { /* The exit status reports early termination. */ });
        child.on("error", reject);
        child.on("close", (code) => {
            if (code !== 0) {
                reject(new Error(error.trim() || "Couldn't start the Windows display helper."));
                return;
            }
            try { resolve(JSON.parse(output)); } catch (failure) { reject(failure); }
        });
        child.stdin.end(input === undefined ? undefined : JSON.stringify(input));
    });
}

async function loadLayout() {
    try {
        const state = JSON.parse(await readFile(layoutPath, "utf8"));
        if (state.version !== 1 || !Array.isArray(state.layout) || !Array.isArray(state.off)) {
            throw new Error("The saved monitor layout uses an unknown format.");
        }
        return state;
    } catch (error) {
        if (error.code === "ENOENT") return { version: 1, layout: [], off: [] };
        throw error;
    }
}

async function saveLayout(state) {
    await mkdir(dataPath, { recursive: true });
    const temporary = join(dataPath, `layout.${process.pid}.tmp`);
    await writeFile(temporary, JSON.stringify(state), "utf8");
    await rename(temporary, layoutPath);
}

function actionSettings(settings) {
    const ids = Array.isArray(settings?.monitorIds)
        ? [...new Set(settings.monitorIds.filter((id) => typeof id === "string" && id.length > 0))]
        : [];
    return { ids, mode: normalizeMode(settings?.mode) };
}

const argument = (name) => process.argv[process.argv.indexOf(name) + 1];
const socket = new WebSocket(`ws://127.0.0.1:${argument("-port")}`, {
    handshakeTimeout: 5000,
    perMessageDeflate: false,
});

function send(event, context, payload) {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ event, context, payload }));
}

function report(error, context) {
    const message = error.message;
    console.error(message);
    send("logMessage", undefined, { message });
    if (context) {
        send("showAlert", context);
        send("sendToPropertyInspector", context, { error: message });
    }
}

function serial(work, context) {
    tasks = tasks.then(work).catch((error) => report(error, context));
}

async function refresh(inventory, forceContext) {
    for (const [context, action] of actions) {
        const fullyOn = action.ids.length > 0 && action.ids.every((id) =>
            inventory.some((display) => display.Id === id && display.Active));
        const state = fullyOn ? 1 : 0;
        if (action.state !== state) {
            send("setState", context, { state });
            action.state = state;
        }
    }
    if (!inspectors.size && !forceContext) return;

    const saved = new Map((await loadLayout()).layout.map((display) => [display.Id, display]));
    const monitors = inventory.map((display) => {
        const previous = saved.get(display.Id);
        return {
            id: display.Id, name: display.Name, number: display.Number ?? previous?.Number,
            active: display.Active, available: true, primary: display.Active && display.X === 0 && display.Y === 0,
        };
    });
    const connected = new Set(monitors.map((monitor) => monitor.id));
    for (const context of new Set([...inspectors, forceContext].filter(Boolean))) {
        const action = actions.get(context);
        const missing = (action?.ids ?? []).filter((id) => !connected.has(id)).map((id) => ({
            id, name: saved.get(id)?.Name ?? "Saved monitor", number: saved.get(id)?.Number,
            active: false, available: false,
        }));
        const payload = { monitors: [...monitors, ...missing], monitorIds: action?.ids ?? [], mode: action?.mode ?? "toggle" };
        const serialized = JSON.stringify(payload);
        if (context === forceContext || action?.inspector !== serialized) {
            send("sendToPropertyInspector", context, payload);
            if (action) action.inspector = serialized;
        }
    }
}

async function switchMonitors(context, { ids, mode }) {
    const state = await loadLayout();
    const inventory = await native("list");
    const plan = planSwitch(inventory, ids, state, mode);
    if (!plan) {
        await refresh(inventory, inspectors.has(context) ? context : undefined);
        return;
    }
    await saveLayout({ ...plan.state, off: [...new Set([...state.off, ...plan.state.off])] });
    try {
        await native("apply", {
            ExpectedActive: inventory.filter((display) => display.Active).map((display) => display.Id),
            Desired: plan.desired,
        });
    } catch (error) {
        await saveLayout({ ...plan.state, off: state.off });
        throw error;
    }
    await refresh(await native("list"), inspectors.has(context) ? context : undefined);
}

socket.addEventListener("open", () => {
    socket.send(JSON.stringify({ event: argument("-registerEvent"), uuid: argument("-pluginUUID") }));
});

socket.addEventListener("message", ({ data }) => {
    const { event, context, payload } = JSON.parse(data);
    switch (event) {
        case "willAppear":
        case "didReceiveSettings": {
            const action = actions.get(context) ?? {};
            Object.assign(action, actionSettings(payload.settings));
            actions.set(context, action);
            serial(async () => refresh(await native("list")), context);
            break;
        }
        case "willDisappear":
            actions.delete(context);
            inspectors.delete(context);
            break;
        case "propertyInspectorDidAppear":
            inspectors.add(context);
            serial(async () => refresh(await native("list"), context), context);
            break;
        case "propertyInspectorDidDisappear":
            inspectors.delete(context);
            break;
        case "sendToPlugin":
            if (payload.request === "monitors") {
                if (!actions.has(context)) actions.set(context, actionSettings(payload.settings));
                inspectors.add(context);
                serial(async () => refresh(await native("list"), context), context);
            }
            break;
        case "keyDown": {
            const settings = actionSettings(payload.settings);
            actions.set(context, { ...actions.get(context), ...settings });
            serial(() => switchMonitors(context, settings), context);
            break;
        }
    }
});

socket.addEventListener("error", () => console.error("Couldn't connect to Stream Deck."));
socket.addEventListener("close", () => clearInterval(poll));

const poll = setInterval(() => {
    if (progress || !actions.size) return;
    progress = true;
    serial(async () => {
        try { await refresh(await native("list")); } finally { progress = false; }
    });
}, 5000);
