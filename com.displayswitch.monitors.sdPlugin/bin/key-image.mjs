export function monitorBadge(ids, numbers) {
    const known = ids.map((id) => numbers.get(id)).filter((number) => /^[1-9]\d*$/.test(number ?? ""));
    const sorted = [...new Set(known)].sort((a, b) => Number(a) - Number(b));
    if (known.length < ids.length) sorted.push("?");
    return sorted.join("·");
}

export function keyImage(state, badge) {
    if (!badge) return undefined;
    const color = state ? "#75ecb8" : "#aeb6c2";
    const symbol = state ? "M30 32l4 4 9-9" : "M30 32h12";
    const fontSize = Math.min(12, Math.floor(88 / badge.length));
    const badgeWidth = Math.max(14, Math.min(65, Math.ceil(badge.length * fontSize * 0.65) + 8));
    const icon = `<svg xmlns="http://www.w3.org/2000/svg" width="72" height="72" viewBox="0 0 72 72">
<rect width="72" height="72" fill="#181e27"/>
<g fill="none" stroke="${color}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">
<rect x="14" y="18" width="44" height="29"/><path d="M36 48v7m-10 0h20 ${symbol}"/>
</g>
<rect x="3" y="2" width="${badgeWidth}" height="13" rx="3" fill="#394452"/>
<text x="7" y="12" font-family="Arial,sans-serif" font-size="${fontSize}" font-weight="bold" fill="#fff">${badge}</text>
</svg>`;
    return `data:image/svg+xml;base64,${Buffer.from(icon, "utf8").toString("base64")}`;
}
