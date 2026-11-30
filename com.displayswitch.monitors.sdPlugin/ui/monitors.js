const list = document.getElementById("monitors");
const status = document.getElementById("status");
const refresh = document.getElementById("refresh");

function showStatus(message, error = false) {
    status.textContent = message;
    status.toggleAttribute("data-error", error);
}

const startupTimeout = setTimeout(() => {
    showStatus("Stream Deck hat die Tasteneinstellungen nicht verbunden. Öffne die Taste erneut.", true);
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
        showStatus("Stream Deck hat die Tastendaten nicht übermittelt. Öffne die Taste erneut.", true);
        return;
    }

    const socket = new WebSocket(`ws://127.0.0.1:${port}`);
    const send = (command, payload) => socket.send(JSON.stringify({ event: command, action, context: uuid, payload }));
    let responseTimeout;

    const request = (attempt) => {
        send("sendToPlugin", { request: "monitors", settings });
        responseTimeout = setTimeout(() => {
            if (attempt < 3) request(attempt + 1);
            else showStatus("Display Switch antwortet nicht. Versuche es mit „Aktualisieren“ oder starte Stream Deck neu.", true);
        }, 2500);
    };
    const load = () => {
        clearTimeout(responseTimeout);
        showStatus("Anzeigen werden geladen …");
        request(1);
    };

    socket.addEventListener("open", () => {
        socket.send(JSON.stringify({ event, uuid }));
        refresh.disabled = false;
        load();
    });
    socket.addEventListener("close", () => {
        clearTimeout(responseTimeout);
        refresh.disabled = true;
        list.querySelectorAll("input").forEach((input) => { input.disabled = true; });
        showStatus("Verbindung zu Stream Deck getrennt.", true);
    });
    refresh.addEventListener("click", load);
    list.addEventListener("change", () => {
        const monitorIds = Array.from(list.querySelectorAll("input:checked"), (input) => input.value);
        settings = { ...settings, monitorIds };
        send("setSettings", settings);
    });

    socket.addEventListener("message", ({ data }) => {
        const { event: command, payload } = JSON.parse(data);
        if (command !== "sendToPropertyInspector") return;
        clearTimeout(responseTimeout);
        if (payload.error) {
            showStatus(payload.error, true);
            return;
        }

        const focused = document.activeElement?.value;
        const labels = payload.monitors.map((monitor) => {
            const label = document.createElement("label");
            const box = document.createElement("input");
            box.type = "checkbox";
            box.value = monitor.id;
            box.checked = payload.monitorIds.includes(monitor.id);

            const title = document.createElement("span");
            title.textContent = monitor.number ? `${monitor.number} · ${monitor.name}` : monitor.name;
            const state = document.createElement("small");
            state.textContent = monitor.primary ? "Hauptmonitor · An" : monitor.active ? "An" :
                monitor.available ? "Aus" : "Nicht erkannt";
            title.append(state);
            label.append(box, title);
            return label;
        });
        list.replaceChildren(...labels);
        if (focused) Array.from(list.querySelectorAll("input")).find((box) => box.value === focused)?.focus();
        showStatus(labels.length ? "Mindestens ein Monitor bleibt aktiv." : "Keine Anzeigen erkannt.");
    });
};
