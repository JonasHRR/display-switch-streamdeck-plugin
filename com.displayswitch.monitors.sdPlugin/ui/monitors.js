const list = document.getElementById("monitors");
const status = document.getElementById("status");
const refresh = document.getElementById("refresh");
const mode = document.getElementById("mode");
const toggleHelp = document.getElementById("toggle-help");

function showStatus(message, error = false) {
    status.textContent = message;
    status.toggleAttribute("data-error", error);
}

const startupTimeout = setTimeout(() => {
    showStatus("Stream Deck hasn't connected the settings panel. Try reopening it.", true);
}, 8000);

window.connectElgatoStreamDeckSocket = (port, uuid, event, info, actionInfo) => {
    clearTimeout(startupTimeout);
    let action, settings;
    try {
        const actionData = JSON.parse(actionInfo);
        ({ action } = actionData);
        settings = actionData.payload?.settings;
        if (!action || !uuid) throw new Error("Missing inspector context");
    } catch {
        showStatus("Stream Deck didn't send the key settings. Try reopening the panel.", true);
        return;
    }

    const socket = new WebSocket(`ws://127.0.0.1:${port}`);
    const send = (command, payload) => socket.send(JSON.stringify({ event: command, action, context: uuid, payload }));
    let responseTimeout;
    let inventoryPoll;

    const request = (attempt) => {
        send("sendToPlugin", { request: "monitors", settings });
        responseTimeout = setTimeout(() => {
            if (attempt < 3) request(attempt + 1);
            else showStatus("Display Switch isn't responding. Hit Refresh or restart Stream Deck.", true);
        }, 2500);
    };
    const load = () => {
        clearTimeout(responseTimeout);
        showStatus("Loading monitors…");
        request(1);
    };

    socket.addEventListener("open", () => {
        socket.send(JSON.stringify({ event, uuid }));
        refresh.disabled = false;
        load();
        inventoryPoll = setInterval(() => {
            if (socket.readyState === WebSocket.OPEN) send("sendToPlugin", { request: "monitors", background: true });
        }, 10000);
    });
    socket.addEventListener("close", () => {
        clearTimeout(responseTimeout);
        clearInterval(inventoryPoll);
        refresh.disabled = true;
        mode.disabled = true;
        list.querySelectorAll("input").forEach((input) => { input.disabled = true; });
        showStatus("Lost the connection to Stream Deck.", true);
    });
    refresh.addEventListener("click", load);
    const save = () => {
        const monitorIds = Array.from(list.querySelectorAll("input:checked"), (input) => input.value);
        settings = { ...settings, monitorIds, mode: mode.value };
        send("setSettings", settings);
    };
    list.addEventListener("change", save);
    mode.addEventListener("change", () => {
        toggleHelp.hidden = mode.value !== "toggle";
        save();
    });

    socket.addEventListener("message", ({ data }) => {
        const { event: command, payload } = JSON.parse(data);
        if (command !== "sendToPropertyInspector") return;
        clearTimeout(responseTimeout);
        if (payload.error) {
            showStatus(payload.error, true);
            return;
        }

        const focused = document.activeElement?.type === "checkbox" ? document.activeElement.value : undefined;
        mode.value = payload.mode ?? "toggle";
        mode.disabled = false;
        toggleHelp.hidden = mode.value !== "toggle";
        const labels = payload.monitors.map((monitor) => {
            const label = document.createElement("label");
            const box = document.createElement("input");
            box.type = "checkbox";
            box.value = monitor.id;
            box.checked = payload.monitorIds.includes(monitor.id);

            const title = document.createElement("span");
            title.textContent = monitor.number ? `${monitor.number} · ${monitor.name}` : monitor.name;
            const state = document.createElement("small");
            state.textContent = monitor.primary ? "Primary · On" : monitor.active ? "On" :
                monitor.available ? "Off" : "Disconnected";
            title.append(state);
            label.append(box, title);
            return label;
        });
        list.replaceChildren(...labels);
        if (focused) Array.from(list.querySelectorAll("input")).find((box) => box.value === focused)?.focus();
        showStatus(labels.length ? "At least one monitor stays on." : "No monitors found.");
    });
};
