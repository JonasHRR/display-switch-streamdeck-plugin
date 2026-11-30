# Display Switch for Stream Deck

Turn monitors on or off from a Stream Deck key and get your layout back when you turn them on again.

## Set up a key

1. Open `DisplaySwitch.streamDeckPlugin` and confirm the install in Stream Deck.
2. Drag **Switch Monitors** from **Display Switch** onto a key.
3. Check the monitors you want that key to control, then pick a **Function**.

| Function | What happens when you press the key |
| --- | --- |
| **On** | Turns on the checked monitors that are off. |
| **Off** | Turns off the checked monitors that are on. |
| **Toggle** | Turns the checked monitors off if they're all on. If any are off, it turns them all on. |

Each key saves its own monitor selection and function. Existing keys default to **Toggle**. Windows always keeps at least one monitor on. It removes switched-off monitors from the desktop, and the monitors may go into standby.

The small numbers in the top-left corner of a key match the monitor numbers in its settings. A key that controls multiple monitors shows their numbers together. A question mark means the monitor's number isn't known yet.

Display Switch saves your layout before turning a monitor off. When you turn it back on, the plugin restores the saved positions, desktop resolutions, orientations, and primary monitor as the available screens allow. To start from a new layout, turn your monitors back on, arrange them in Windows, then use the key again.

## Build it yourself

You'll need Windows 10 or later, Stream Deck 7.6 or later, and your monitors set to **Extend** in Windows. The plugin uses Windows display settings and Stream Deck's built-in Node.js 20. The WebSocket client `ws` is bundled.

From the project folder, run `.\build.ps1` in PowerShell. It uses the Windows .NET Framework C# compiler and creates `dist\DisplaySwitch.streamDeckPlugin`.

The saved monitor layout lives in `%LOCALAPPDATA%\DisplaySwitchStreamDeck\layout.json`.

Run the layout, switch state, and key image tests with `node --test test/display-switch.test.mjs` using Node.js 20 or later.

## License

Display Switch is shared under the [MIT License](LICENSE). The bundled WebSocket client keeps its [own MIT notice](com.displayswitch.monitors.sdPlugin/bin/node_modules/ws/LICENSE).
