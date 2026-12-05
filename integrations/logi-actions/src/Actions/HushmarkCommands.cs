using System.Text.Json;

namespace Loupedeck.HushmarkPlugin.Actions;

public sealed class HushmarkCommands : PluginDynamicCommand
{
    private const string ActionGroup = "Hushmark";

    public HushmarkCommands()
        : base(DeviceType.All)
    {
        this.AddParameter("capture", "Quick Capture", ActionGroup);
        this.AddParameter("capture:Allgemein", "Quick Capture: Allgemein", ActionGroup);
        this.AddParameter("open-today", "Open Today", ActionGroup);
        this.AddParameter("focus-mode", "Toggle Focus Mode", ActionGroup);
        this.AddParameter("where-was-i", "Where Was I?", ActionGroup);
        this.AddParameter("inbox-triage", "Inbox Triage", ActionGroup);
        this.RegisterRecentDumpLists();
    }

    protected override void RunCommand(string actionParameter)
    {
        if (string.IsNullOrWhiteSpace(actionParameter))
        {
            return;
        }

        if (!HushmarkBridge.Dispatch(actionParameter, out var error) && !string.IsNullOrWhiteSpace(error))
        {
            this.Plugin?.Log.Warning($"Hushmark action '{actionParameter}' failed: {error}");
        }
    }

    private void RegisterRecentDumpLists()
    {
        try
        {
            var configPath = Path.Combine(HushmarkBridge.DefaultUserDataPath(), "config.json");
            if (!File.Exists(configPath))
            {
                return;
            }

            using var stream = File.OpenRead(configPath);
            using var doc = JsonDocument.Parse(stream);
            if (!doc.RootElement.TryGetProperty("capture", out var captureEl) ||
                !captureEl.TryGetProperty("recent", out var recentEl) ||
                recentEl.ValueKind != JsonValueKind.Array)
            {
                return;
            }

            foreach (var item in recentEl.EnumerateArray())
            {
                if (item.ValueKind != JsonValueKind.String)
                {
                    continue;
                }

                var relPath = item.GetString()?.Trim();
                if (string.IsNullOrEmpty(relPath))
                {
                    continue;
                }

                var label = FormatListLabel(relPath);
                this.AddParameter($"capture:{relPath}", $"Quick Capture: {label}", ActionGroup);
            }
        }
        catch
        {
            // Missing or unreadable config.json should never block loading core commands.
        }
    }

    private static string FormatListLabel(string relPath)
    {
        var parts = relPath.Split('/', StringSplitOptions.RemoveEmptyEntries);
        return parts.Length >= 2 ? parts[^2] : Path.GetFileNameWithoutExtension(relPath);
    }
}
