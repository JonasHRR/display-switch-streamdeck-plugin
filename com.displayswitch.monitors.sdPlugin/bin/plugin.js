import { spawn } from "node:child_process";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";
import { keyImage, monitorBadge } from "./key-image.mjs";
import { normalizeMode, planSwitch } from "./layout.mjs";
import { applySwitch } from "./switch-state.mjs";

const helperPath = fileURLToPath(new URL("./display-config.exe", import.meta.url));
const dataPath = join(process.env.LOCALAPPDATA, "DisplaySwitchStreamDeck");
const layoutPath = join(dataPath, "layout.json");
const actions = new Map();
const inspectors = new Set();
const monitorNumbers = new Map();
let activeMonitors = new Map();
let loadedNumbers = false;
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
                const failure = new Error(error.trim() || "Couldn't start the Windows display helper.");
                failure.layoutUncertain = command === "apply" && code !== 1;
                reject(failure);
                return;
            }
            try {
                resolve(JSON.parse(output));
            } catch (failure) {
                failure.layoutUncertain = command === "apply";
                reject(failure);
            }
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

function rememberNumbers(inventory) {
    for (const display of inventory) {
        if (display.Number) monitorNumbers.set(display.Id, display.Number);
    }
}

async function refreshKeys(inventory) {
    if (!loadedNumbers) {
        loadedNumbers = true;
        try {
            rememberNumbers((await loadLayout()).layout);
        } catch (error) {
            report(error);
        }
    }
    activeMonitors = new Map(inventory.filter((display) => display.Active).map((display) => [display.Id, display]));
    rememberNumbers(activeMonitors.values());

    for (const [context, action] of actions) {
        const fullyOn = action.ids.length > 0 && action.ids.every((id) => activeMonitors.has(id));
        const state = fullyOn ? 1 : 0;
        const badge = monitorBadge(action.ids, monitorNumbers);
        if (action.badge !== badge) {
            if (badge || action.badge) {
                for (const imageState of [0, 1]) {
                    send("setImage", context, { state: imageState, target: 0, image: keyImage(imageState, badge) });
                }
            }
            action.badge = badge;
        }
        if (action.state !== state) {
            send("setState", context, { state });
            action.state = state;
        }
    }
}

async function refreshInspectors(forceContext) {
    if (!inspectors.size && !forceContext) return;

    const inventory = await native("list");
    const saved = new Map((await loadLayout()).layout.map((display) => [display.Id, display]));
    const monitors = inventory.map((display) => {
        return {
            id: display.Id, name: display.Name, number: display.Number ?? monitorNumbers.get(display.Id) ?? saved.get(display.Id)?.Number,
            active: display.Active, available: true, primary: display.Active && display.X === 0 && display.Y === 0,
        };
    });
    const connected = new Set(monitors.map((monitor) => monitor.id));
    for (const context of new Set([...inspectors, forceContext].filter(Boolean))) {
        const action = actions.get(context);
        const missing = (action?.ids ?? []).filter((id) => !connected.has(id)).map((id) => {
            const active = activeMonitors.get(id);
            return {
                id, name: active?.Name ?? saved.get(id)?.Name ?? "Saved monitor",
                number: monitorNumbers.get(id) ?? saved.get(id)?.Number, active: Boolean(active), available: Boolean(active),
            };
        });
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
    const inventory = await native("list-for-switch");
    const plan = planSwitch(inventory, ids, state, mode);
    if (!plan) {
        await refreshKeys(inventory);
        await refreshInspectors(inspectors.has(context) ? context : undefined);
        return;
    }

    rememberNumbers(inventory);
    await applySwitch(state, plan, (desired) => native("apply", {
        ExpectedActive: inventory.filter((display) => display.Active).map((display) => display.Id),
        Desired: desired,
    }), saveLayout);
    await refreshKeys(await native("list-active"));
    await refreshInspectors(inspectors.has(context) ? context : undefined);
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
            serial(async () => {
                await refreshKeys(await native("list-active"));
                if (inspectors.has(context)) await refreshInspectors();
            }, context);
            break;
        }
        case "willDisappear":
            actions.delete(context);
            inspectors.delete(context);
            break;
        case "propertyInspectorDidAppear":
            inspectors.add(context);
            serial(() => refreshInspectors(context), context);
            break;
        case "propertyInspectorDidDisappear":
            inspectors.delete(context);
            break;
        case "sendToPlugin":
            if (payload.request === "monitors") {
                if (payload.background) {
                    if (inspectors.has(context)) serial(() => refreshInspectors(), context);
                    break;
                }
                if (!actions.has(context)) actions.set(context, actionSettings(payload.settings));
                inspectors.add(context);
                serial(() => refreshInspectors(context), context);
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
        try { await refreshKeys(await native("list-active")); } finally { progress = false; }
    });
}, 5000);
