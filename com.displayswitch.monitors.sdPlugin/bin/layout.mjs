const right = (display) => display.X + display.Width;
const bottom = (display) => display.Y + display.Height;

function overlaps(a, b) {
    return a.X < right(b) && b.X < right(a) && a.Y < bottom(b) && b.Y < bottom(a);
}

function borders(a, b) {
    const alongX = a.X < right(b) && b.X < right(a);
    const alongY = a.Y < bottom(b) && b.Y < bottom(a);
    return (alongX && (bottom(a) === b.Y || bottom(b) === a.Y)) ||
        (alongY && (right(a) === b.X || right(b) === a.X));
}

function nearestEdge(display, placed) {
    let best;
    let smallestMove = Infinity;
    for (const neighbor of placed) {
        const x = Math.min(Math.max(display.X, neighbor.X - display.Width + 1), right(neighbor) - 1);
        const y = Math.min(Math.max(display.Y, neighbor.Y - display.Height + 1), bottom(neighbor) - 1);
        const positions = [
            { X: x, Y: bottom(neighbor) }, { X: x, Y: neighbor.Y - display.Height },
            { X: right(neighbor), Y: y }, { X: neighbor.X - display.Width, Y: y },
        ];
        for (const position of positions) {
            const candidate = { ...display, ...position };
            if (placed.some((other) => overlaps(candidate, other))) continue;
            const distance = (candidate.X - display.X) ** 2 + (candidate.Y - display.Y) ** 2;
            if (distance < smallestMove) {
                smallestMove = distance;
                best = candidate;
            }
        }
    }
    if (best) return best;
    throw new Error("Für die verbleibenden Anzeigen konnte keine zusammenhängende Anordnung erstellt werden.");
}

export function arrange(displays, primaryId) {
    const primary = displays.find((display) => display.Id === primaryId) ?? displays[0];
    const placed = [primary];
    const pending = displays.filter((display) => display !== primary);

    while (pending.length) {
        const adjoining = pending.findIndex((display) =>
            placed.some((other) => borders(display, other)) && !placed.some((other) => overlaps(display, other)));
        if (adjoining !== -1) {
            placed.push(pending.splice(adjoining, 1)[0]);
        } else {
            // Windows requires a connected desktop. Move a screen only if the saved edge is unavailable.
            placed.push(nearestEdge(pending.shift(), placed));
        }
    }
    return placed.map((display) => ({ ...display, X: display.X - primary.X, Y: display.Y - primary.Y }));
}

function isPrimary(display) {
    return display.X === 0 && display.Y === 0;
}

export function planSwitch(inventory, selectedIds, state) {
    if (!selectedIds.length) throw new Error("Wähle in den Tasteneinstellungen mindestens einen Monitor aus.");
    const online = new Map(inventory.map((display) => [display.Id, display]));
    const active = inventory.filter((display) => display.Active);
    const selected = selectedIds.map((id) => online.get(id));
    if (selected.some((display) => !display)) throw new Error("Eine ausgewählte Anzeige ist derzeit nicht verbunden.");
    if (active.some((display, index) => active.slice(0, index).some((other) => overlaps(display, other)))) {
        throw new Error("Monitor umschalten setzt einen erweiterten Windows-Desktop voraus.");
    }

    const turningOff = selected.every((display) => display.Active);
    const targets = new Set(selectedIds);
    const remaining = active.filter((display) => !turningOff || !targets.has(display.Id));
    if (!remaining.length) throw new Error("Mindestens ein Monitor muss eingeschaltet bleiben.");

    const off = state.off.filter((id) => !online.get(id)?.Active);
    const saved = new Map(state.layout.map((display) => [display.Id, display]));
    if (!off.length) {
        // Capture current positions before the first switch. A later partial desktop cannot overwrite them.
        for (const display of active) saved.set(display.Id, display);
    } else {
        for (const display of active) {
            if (!saved.has(display.Id)) saved.set(display.Id, display);
        }
    }

    let desired;
    if (turningOff) {
        desired = arrange(remaining, remaining.find(isPrimary)?.Id);
    } else {
        const known = active.filter((display) => saved.has(display.Id)).map((display) => saved.get(display.Id));
        for (const display of selected.filter((item) => !item.Active)) {
            known.push(saved.get(display.Id) ?? {
                ...display, X: Math.max(...known.map(right)), Y: active.find(isPrimary)?.Y ?? 0,
            });
        }
        const savedPrimary = known.find((display) => isPrimary(display) && state.layout.some((entry) =>
            entry.Id === display.Id && isPrimary(entry)));
        desired = arrange(known, (off.length ? savedPrimary : null)?.Id ?? active.find(isPrimary)?.Id);
    }

    return {
        desired,
        state: {
            version: 1,
            layout: [...saved.values()],
            off: turningOff ? [...new Set([...off, ...selectedIds])] : off.filter((id) => !targets.has(id)),
        },
    };
}
