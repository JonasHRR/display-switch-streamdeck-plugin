export async function applySwitch(before, plan, apply, save) {
    // Keep the original layout on disk if the helper or plugin stops during the switch.
    await save({ ...plan.state, off: [...new Set([...before.off, ...plan.state.off])] });
    try {
        await apply(plan.desired);
    } catch (error) {
        // The helper reports whether it couldn't confirm the old layout was restored.
        if (!error.layoutUncertain) await save(before);
        throw error;
    }
    await save(plan.state);
}
