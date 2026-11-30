using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

internal static class DisplayConfig
{
    private const uint AllPaths = 1, ActivePaths = 2, Active = 1, InvalidIndex = uint.MaxValue;
    private const uint Validate = 0x40, Apply = 0x80, Supplied = 0x20, Save = 0x200, AllowChanges = 0x400;

    [StructLayout(LayoutKind.Sequential)]
    private struct Adapter { public uint Low; public int High; }

    [StructLayout(LayoutKind.Sequential)]
    public struct Rate { public uint Numerator, Denominator; }

    [StructLayout(LayoutKind.Sequential)]
    private struct Point { public int X, Y; }

    [StructLayout(LayoutKind.Sequential)]
    public struct Size { public uint Width, Height; }

    [StructLayout(LayoutKind.Sequential)]
    public struct Signal
    {
        public ulong PixelRate;
        public Rate HSync, VSync;
        public Size ActiveSize, TotalSize;
        public uint VideoStandard, Scan;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct SourceMode { public uint Width, Height, PixelFormat; public Point Position; }

    [StructLayout(LayoutKind.Explicit, Size = 48)]
    private struct ModeData
    {
        [FieldOffset(0)] public SourceMode Source;
        [FieldOffset(0)] public Signal Target;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Mode { public uint Type, Id; public Adapter Adapter; public ModeData Data; }

    [StructLayout(LayoutKind.Sequential)]
    private struct PathSource { public Adapter Adapter; public uint Id, ModeIndex, Status; }

    [StructLayout(LayoutKind.Sequential)]
    private struct PathTarget
    {
        public Adapter Adapter;
        public uint Id, ModeIndex, Technology, Rotation, Scaling;
        public Rate Refresh;
        public uint Scan;
        [MarshalAs(UnmanagedType.Bool)] public bool Available;
        public uint Status;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Path { public PathSource Source; public PathTarget Target; public uint Flags; }

    [StructLayout(LayoutKind.Sequential)]
    private struct Header { public uint Type, Size; public Adapter Adapter; public uint Id; }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct TargetName
    {
        public Header Header;
        public uint Flags, Technology;
        public ushort EdidManufacturer, EdidProduct;
        public uint Connector;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string FriendlyName;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DevicePath;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct SourceName
    {
        public Header Header;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string GdiName;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct PreferredMode { public Header Header; public uint Width, Height; public Signal Signal; }

    [DllImport("user32.dll")]
    private static extern int GetDisplayConfigBufferSizes(uint flags, out uint paths, out uint modes);

    [DllImport("user32.dll")]
    private static extern int QueryDisplayConfig(uint flags, ref uint pathCount, [Out] Path[] paths,
        ref uint modeCount, [Out] Mode[] modes, IntPtr topology);

    [DllImport("user32.dll")]
    private static extern int SetDisplayConfig(uint pathCount, [In] Path[] paths, uint modeCount,
        [In] Mode[] modes, uint flags);

    [DllImport("user32.dll", EntryPoint = "DisplayConfigGetDeviceInfo")]
    private static extern int GetTargetName(ref TargetName packet);

    [DllImport("user32.dll", EntryPoint = "DisplayConfigGetDeviceInfo")]
    private static extern int GetSourceName(ref SourceName packet);

    [DllImport("user32.dll", EntryPoint = "DisplayConfigGetDeviceInfo")]
    private static extern int GetPreferredMode(ref PreferredMode packet);

    public sealed class Display
    {
        public string Id { get; set; }
        public string Name { get; set; }
        public string Number { get; set; }
        public bool Active { get; set; }
        public int X { get; set; }
        public int Y { get; set; }
        public uint Width { get; set; }
        public uint Height { get; set; }
        public uint PixelFormat { get; set; }
        public uint Rotation { get; set; }
        public uint Scaling { get; set; }
        public uint Scan { get; set; }
        public Rate Refresh { get; set; }
        public Signal Signal { get; set; }
    }

    public sealed class ChangeRequest
    {
        public string[] ExpectedActive { get; set; }
        public Display[] Desired { get; set; }
    }

    private sealed class Configuration
    {
        public Path[] Paths;
        public Mode[] Modes;

        public int Set(uint flags)
        {
            return SetDisplayConfig((uint)Paths.Length, Paths, (uint)Modes.Length, Modes, Supplied | flags);
        }
    }

    private sealed class Output
    {
        public Display Display;
        public readonly List<Path> Options = new List<Path>();
    }

    private static void Check(int result, string operation)
    {
        if (result != 0) throw new InvalidOperationException(operation + " (Windows-Fehler " + result + ").");
    }

    private static Configuration Query(uint flags)
    {
        // The set of available paths can change between the two Windows calls.
        for (int attempt = 0; attempt < 5; attempt++)
        {
            uint paths, modes;
            Check(GetDisplayConfigBufferSizes(flags, out paths, out modes), "Windows-Anzeigen konnten nicht ermittelt werden");
            var config = new Configuration { Paths = new Path[paths], Modes = new Mode[modes] };
            int result = QueryDisplayConfig(flags, ref paths, config.Paths, ref modes, config.Modes, IntPtr.Zero);
            if (result == 122) continue;
            Check(result, "Windows-Anzeigen konnten nicht gelesen werden");
            Array.Resize(ref config.Paths, (int)paths);
            Array.Resize(ref config.Modes, (int)modes);
            return config;
        }
        throw new InvalidOperationException("Die angeschlossenen Anzeigen haben sich geändert. Erneut versuchen.");
    }

    private static Header Request<T>(uint type, Adapter adapter, uint id)
    {
        return new Header { Type = type, Size = (uint)Marshal.SizeOf(typeof(T)), Adapter = adapter, Id = id };
    }

    private static string Endpoint(Adapter adapter, uint id)
    {
        return adapter.High + ":" + adapter.Low + ":" + id;
    }

    private static List<Output> Inventory(Configuration active, bool includeInactive)
    {
        var outputs = new List<Output>();
        var targets = new Dictionary<string, Output>();
        var candidates = active.Paths.Select(path => new { Path = path, IsActive = true }).Concat(
            (includeInactive ? Query(AllPaths).Paths : new Path[0]).Select(path => new { Path = path, IsActive = false }));
        foreach (var candidate in candidates)
        {
            var path = candidate.Path;
            if (!path.Target.Available && !candidate.IsActive) continue;
            string key = Endpoint(path.Target.Adapter, path.Target.Id);
            Output output;
            if (!targets.TryGetValue(key, out output))
            {
                var name = new TargetName { Header = Request<TargetName>(2, path.Target.Adapter, path.Target.Id) };
                GetTargetName(ref name);
                var display = new Display
                {
                    Id = String.IsNullOrEmpty(name.DevicePath) ? "output:" + key : name.DevicePath.ToLowerInvariant(),
                    Name = String.IsNullOrEmpty(name.FriendlyName) ? "Anzeige" : name.FriendlyName,
                    Active = candidate.IsActive,
                    Rotation = path.Target.Rotation == 0 ? 1 : path.Target.Rotation,
                    Scaling = path.Target.Scaling == 0 ? 128 : path.Target.Scaling,
                    Refresh = path.Target.Refresh,
                    Scan = path.Target.Scan,
                    PixelFormat = 4
                };

                if (display.Active)
                {
                    if (path.Source.ModeIndex >= active.Modes.Length)
                        throw new InvalidOperationException("Windows hat die Position einer aktiven Anzeige nicht geliefert.");
                    var source = active.Modes[path.Source.ModeIndex].Data.Source;
                    display.X = source.Position.X;
                    display.Y = source.Position.Y;
                    display.Width = source.Width;
                    display.Height = source.Height;
                    display.PixelFormat = source.PixelFormat;
                    if (path.Target.ModeIndex < active.Modes.Length)
                        display.Signal = active.Modes[path.Target.ModeIndex].Data.Target;
                    var sourceName = new SourceName { Header = Request<SourceName>(1, path.Source.Adapter, path.Source.Id) };
                    if (GetSourceName(ref sourceName) == 0 && !String.IsNullOrEmpty(sourceName.GdiName) &&
                        sourceName.GdiName.StartsWith(@"\\.\DISPLAY", StringComparison.OrdinalIgnoreCase))
                        display.Number = sourceName.GdiName.Substring(@"\\.\DISPLAY".Length);
                }
                else
                {
                    var preferred = new PreferredMode { Header = Request<PreferredMode>(3, path.Target.Adapter, path.Target.Id) };
                    bool found = GetPreferredMode(ref preferred) == 0 && preferred.Width != 0 && preferred.Height != 0;
                    display.Width = found ? preferred.Width : 1024;
                    display.Height = found ? preferred.Height : 768;
                    display.Signal = preferred.Signal;
                    display.Refresh = preferred.Signal.VSync;
                    display.Scan = preferred.Signal.Scan;
                }

                output = new Output { Display = display };
                targets.Add(key, output);
                outputs.Add(output);
            }
            if (!output.Options.Any(option => option.Source.Id == path.Source.Id && option.Source.Adapter.Equals(path.Source.Adapter)))
                output.Options.Add(path);
        }
        return outputs;
    }

    private static bool AssignSources(Output[] outputs, Path[] paths, HashSet<string> inUse, int index)
    {
        if (index == outputs.Length) return true;
        foreach (Path candidate in outputs[index].Options)
        {
            string source = Endpoint(candidate.Source.Adapter, candidate.Source.Id);
            if (!inUse.Add(source)) continue;
            paths[index] = candidate;
            if (AssignSources(outputs, paths, inUse, index + 1)) return true;
            inUse.Remove(source);
        }
        return false;
    }

    private static Configuration Build(List<Output> outputs, Display[] desired)
    {
        if (desired.Length == 0 || desired.Count(d => d.X == 0 && d.Y == 0) != 1 ||
            desired.Any(d => d.Width == 0 || d.Height == 0) || desired.Select(d => d.Id).Distinct().Count() != desired.Length)
            throw new InvalidOperationException("Die Anordnung benötigt mindestens eine Anzeige und genau einen Hauptmonitor.");

        var requested = desired.Select(d => outputs.SingleOrDefault(o => o.Display.Id == d.Id)).ToArray();
        if (requested.Any(o => o == null))
            throw new InvalidOperationException("Mindestens eine ausgewählte Anzeige ist nicht mehr verbunden.");
        var paths = new Path[desired.Length];
        if (!AssignSources(requested, paths, new HashSet<string>(), 0))
            throw new InvalidOperationException("Windows kann diesen Anzeigen keine getrennten Bildquellen zuweisen.");

        var modes = new List<Mode>();
        for (int i = 0; i < desired.Length; i++)
        {
            var display = desired[i];
            var path = paths[i];
            path.Flags |= Active;
            path.Source.ModeIndex = (uint)modes.Count;
            modes.Add(new Mode
            {
                Type = 1, Id = path.Source.Id, Adapter = path.Source.Adapter,
                Data = new ModeData { Source = new SourceMode
                {
                    Width = display.Width, Height = display.Height, PixelFormat = display.PixelFormat,
                    Position = new Point { X = display.X, Y = display.Y }
                }}
            });
            path.Target.ModeIndex = InvalidIndex;
            path.Target.Rotation = display.Rotation;
            path.Target.Scaling = display.Scaling;
            path.Target.Refresh = display.Refresh;
            path.Target.Scan = display.Scan;
            if (display.Signal.PixelRate != 0)
            {
                path.Target.ModeIndex = (uint)modes.Count;
                modes.Add(new Mode { Type = 2, Id = path.Target.Id, Adapter = path.Target.Adapter,
                    Data = new ModeData { Target = display.Signal } });
            }
            paths[i] = path;
        }
        return new Configuration { Paths = paths, Modes = modes.ToArray() };
    }

    private static bool Matches(Display[] desired, List<Output> actual)
    {
        return desired.Length == actual.Count && desired.All(d => actual.Any(o =>
            o.Display.Id == d.Id && o.Display.X == d.X && o.Display.Y == d.Y &&
            o.Display.Width == d.Width && o.Display.Height == d.Height && o.Display.Rotation == d.Rotation));
    }

    private static void Change(string command, ChangeRequest request)
    {
        var before = Query(ActivePaths);
        var outputs = Inventory(before, true);
        var active = new HashSet<string>(outputs.Where(o => o.Display.Active).Select(o => o.Display.Id));
        if (!active.SetEquals(request.ExpectedActive))
            throw new InvalidOperationException("Die aktiven Anzeigen haben sich geändert. Drücke die Taste erneut.");
        var desired = request.Desired;
        var proposed = Build(outputs, desired);
        int validation = proposed.Set(Validate);
        if (validation == 5)
            throw new InvalidOperationException("Windows verweigert den Zugriff auf den aktiven Desktop (Windows-Fehler 5).");
        uint options = 0;
        if (validation != 0)
        {
            options = AllowChanges;
            Check(proposed.Set(Validate | options), "Windows hat die gewünschte Anordnung abgelehnt");
        }
        if (command == "validate") return;

        try
        {
            // Save only after verifying that the driver applied the requested positions.
            Check(proposed.Set(Apply | options), "Die Anzeigen konnten nicht umgeschaltet werden");
            for (int attempt = 0; attempt < 5; attempt++)
            {
                var current = Query(ActivePaths);
                if (Matches(desired, Inventory(current, false)))
                {
                    Check(current.Set(Apply | Save), "Windows konnte die Anordnung nicht speichern");
                    return;
                }
                Thread.Sleep(300);
            }
            throw new InvalidOperationException("Der Grafiktreiber hat die gewünschte Anordnung verändert.");
        }
        catch (Exception error)
        {
            Check(before.Set(Apply), "Wiederherstellen der vorherigen Windows-Anordnung fehlgeschlagen");
            throw new InvalidOperationException(error.Message + " Die vorherige Anordnung wurde wiederhergestellt.");
        }
    }

    public static int Main(string[] args)
    {
        Console.InputEncoding = new UTF8Encoding(false);
        Console.OutputEncoding = new UTF8Encoding(false);
        var json = new JavaScriptSerializer();
        try
        {
            string command = args.Length == 1 ? args[0] : "";
            switch (command)
            {
                case "list":
                    Console.WriteLine(json.Serialize(Inventory(Query(ActivePaths), true).Select(o => o.Display).ToArray()));
                    break;
                case "validate":
                case "apply":
                    Change(command, json.Deserialize<ChangeRequest>(Console.In.ReadToEnd()));
                    Console.WriteLine("true");
                    break;
                default:
                    throw new ArgumentException("Erwartet: list, validate oder apply.");
            }
            return 0;
        }
        catch (Exception error)
        {
            Console.Error.WriteLine(error.Message);
            return 1;
        }
    }
}
