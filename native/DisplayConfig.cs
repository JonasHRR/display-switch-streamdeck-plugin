using System;
using System.Collections.Generic;
using System.IO;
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
        if (result != 0) throw new InvalidOperationException(operation + " (Windows error " + result + ").");
    }

    private static Configuration Query(uint flags)
    {
        // The set of available paths can change between the two Windows calls.
        for (int attempt = 0; attempt < 5; attempt++)
        {
            uint paths, modes;
            Check(GetDisplayConfigBufferSizes(flags, out paths, out modes), "Couldn't find your Windows monitors");
            var config = new Configuration { Paths = new Path[paths], Modes = new Mode[modes] };
            int result = QueryDisplayConfig(flags, ref paths, config.Paths, ref modes, config.Modes, IntPtr.Zero);
            if (result == 122) continue;
            Check(result, "Couldn't read your Windows monitor setup");
            Array.Resize(ref config.Paths, (int)paths);
            Array.Resize(ref config.Modes, (int)modes);
            return config;
        }
        throw new InvalidOperationException("The connected monitors changed. Give it another try.");
    }

    private static Header Request<T>(uint type, Adapter adapter, uint id)
    {
        return new Header { Type = type, Size = (uint)Marshal.SizeOf(typeof(T)), Adapter = adapter, Id = id };
    }

    private static string Endpoint(Adapter adapter, uint id)
    {
        return adapter.High + ":" + adapter.Low + ":" + id;
    }

    private static Display Identify(Path path, bool isActive, string endpoint)
    {
        var name = new TargetName { Header = Request<TargetName>(2, path.Target.Adapter, path.Target.Id) };
        GetTargetName(ref name);
        var display = new Display
        {
            Id = String.IsNullOrEmpty(name.DevicePath) ? "output:" + endpoint : name.DevicePath.ToLowerInvariant(),
            Name = String.IsNullOrEmpty(name.FriendlyName) ? "Monitor" : name.FriendlyName,
            Active = isActive,
            Rotation = path.Target.Rotation == 0 ? 1 : path.Target.Rotation,
            Scaling = path.Target.Scaling == 0 ? 128 : path.Target.Scaling,
            Refresh = path.Target.Refresh,
            Scan = path.Target.Scan,
            PixelFormat = 4
        };

        if (isActive)
        {
            var sourceName = new SourceName { Header = Request<SourceName>(1, path.Source.Adapter, path.Source.Id) };
            if (GetSourceName(ref sourceName) == 0 && !String.IsNullOrEmpty(sourceName.GdiName) &&
                sourceName.GdiName.StartsWith(@"\\.\DISPLAY", StringComparison.OrdinalIgnoreCase))
                display.Number = sourceName.GdiName.Substring(@"\\.\DISPLAY".Length);
        }
        return display;
    }

    private static List<Output> Inventory(Configuration active, bool includeInactive, bool tolerateMissingModes = false)
    {
        var outputs = new List<Output>();
        var targets = new Dictionary<string, Output>();
        var skippedActive = new HashSet<string>();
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
                if (!candidate.IsActive && skippedActive.Contains(key)) continue;
                if (candidate.IsActive && (path.Source.ModeIndex >= active.Modes.Length ||
                    active.Modes[path.Source.ModeIndex].Type != 1))
                {
                    if (!tolerateMissingModes)
                        throw new InvalidOperationException("Windows didn't report the position of an active monitor.");
                    // This target is active even if an alternate path shows up in the all-paths query.
                    skippedActive.Add(key);
                    continue;
                }

                var display = Identify(path, candidate.IsActive, key);
                if (display.Active)
                {
                    var source = active.Modes[path.Source.ModeIndex].Data.Source;
                    display.X = source.Position.X;
                    display.Y = source.Position.Y;
                    display.Width = source.Width;
                    display.Height = source.Height;
                    display.PixelFormat = source.PixelFormat;
                    if (path.Target.ModeIndex < active.Modes.Length && active.Modes[path.Target.ModeIndex].Type == 2)
                        display.Signal = active.Modes[path.Target.ModeIndex].Data.Target;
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

    private static object ListActive()
    {
        return Query(ActivePaths).Paths.GroupBy(path => Endpoint(path.Target.Adapter, path.Target.Id))
            .Select(group => Identify(group.First(), true, group.Key))
            .Select(display => new { display.Id, display.Name, display.Number, display.Active }).ToArray();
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
            throw new InvalidOperationException("Your layout needs at least one monitor and a single primary monitor.");

        var requested = desired.Select(d => outputs.SingleOrDefault(o => o.Display.Id == d.Id)).ToArray();
        if (requested.Any(o => o == null))
            throw new InvalidOperationException("One or more selected monitors just disconnected.");
        var paths = new Path[desired.Length];
        if (!AssignSources(requested, paths, new HashSet<string>(), 0))
            throw new InvalidOperationException("Windows couldn't set these monitors up as separate displays.");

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

    private sealed class RollbackFailedException : Exception
    {
        public RollbackFailedException(string message, Exception cause) : base(message, cause) { }
    }

    private static void Change(string command, ChangeRequest request)
    {
        var before = Query(ActivePaths);
        var outputs = Inventory(before, true);
        var active = new HashSet<string>(outputs.Where(o => o.Display.Active).Select(o => o.Display.Id));
        if (!active.SetEquals(request.ExpectedActive))
            throw new InvalidOperationException("The active monitors changed. Press the key again.");
        var desired = request.Desired;
        var proposed = Build(outputs, desired);
        int validation = proposed.Set(Validate);
        if (validation == 5)
            throw new InvalidOperationException("Windows blocked access to the active desktop (Windows error 5).");
        uint options = 0;
        if (validation != 0)
        {
            options = AllowChanges;
            Check(proposed.Set(Validate | options), "Windows rejected that monitor layout");
        }
        if (command == "validate") return;

        try
        {
            // Save only after verifying that the driver applied the requested positions.
            Check(proposed.Set(Apply | options), "Couldn't switch the monitors");
            for (int attempt = 0; attempt < 5; attempt++)
            {
                var current = Query(ActivePaths);
                if (Matches(desired, Inventory(current, false)))
                {
                    Check(current.Set(Apply | Save), "Windows couldn't save the layout");
                    return;
                }
                Thread.Sleep(300);
            }
            throw new InvalidOperationException("The graphics driver changed the requested layout.");
        }
        catch (Exception error)
        {
            int rollback = before.Set(Apply);
            if (rollback != 0)
                throw new RollbackFailedException(error.Message + " Couldn't restore the previous Windows layout (Windows error " + rollback + ").", error);
            throw new InvalidOperationException(error.Message + " Your previous layout was restored.");
        }
    }

    public static int Main(string[] args)
    {
        try
        {
            var utf8 = new UTF8Encoding(false);
            Console.OutputEncoding = utf8;
            var json = new JavaScriptSerializer();
            string command = args.Length == 1 ? args[0] : "";
            switch (command)
            {
                case "list":
                case "list-for-switch":
                    Console.WriteLine(json.Serialize(Inventory(Query(ActivePaths), true, command == "list").Select(o => o.Display).ToArray()));
                    break;
                case "list-active":
                    Console.WriteLine(json.Serialize(ListActive()));
                    break;
                case "validate":
                case "apply":
                    using (var input = new StreamReader(Console.OpenStandardInput(), utf8, false))
                        Change(command, json.Deserialize<ChangeRequest>(input.ReadToEnd()));
                    Console.WriteLine("true");
                    break;
                default:
                    throw new ArgumentException("Use list, list-active, list-for-switch, validate, or apply.");
            }
            return 0;
        }
        catch (Exception error)
        {
            Console.Error.WriteLine(error.Message);
            return error is RollbackFailedException ? 2 : 1;
        }
    }
}
