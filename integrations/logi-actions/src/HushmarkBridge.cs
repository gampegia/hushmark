using System.Diagnostics;
using System.IO.Pipes;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace Loupedeck.HushmarkPlugin;

internal static class HushmarkBridge
{
    private static readonly UTF8Encoding Utf8NoBom = new(encoderShouldEmitUTF8Identifier: false);

    public static string DefaultUserDataPath()
    {
        var appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
        return Path.Combine(appData, "Hushmark");
    }

    /// <summary>
    /// Matches Node `pipeNameForUserData`: SHA-1 of lowercased userData path, first 16 hex chars.
    /// </summary>
    public static string PipeNameForUserData(string userDataPath)
    {
        var bytes = Utf8NoBom.GetBytes(userDataPath.ToLowerInvariant());
        var hash = SHA1.HashData(bytes);
        var hex16 = Convert.ToHexStringLower(hash)[..16];
        return $"hushmark-{hex16}";
    }

    public static string PipePathForUserData(string userDataPath) => $@"\\.\pipe\{PipeNameForUserData(userDataPath)}";

    public static bool Dispatch(string action, out string? error, string? userDataPath = null, int timeoutMs = 1500)
    {
        var userData = string.IsNullOrWhiteSpace(userDataPath) ? DefaultUserDataPath() : userDataPath;
        var pipeName = PipeNameForUserData(userData);

        if (TrySendOverPipe(pipeName, action, timeoutMs, out var connected, out error))
        {
            return true;
        }

        // Only fall back to launching Hushmark.exe if no running instance answered the pipe.
        if (connected)
        {
            return false;
        }

        return LaunchWithAction(action, out error);
    }

    private static bool TrySendOverPipe(
        string pipeName,
        string action,
        int timeoutMs,
        out bool connected,
        out string? error)
    {
        connected = false;
        error = null;

        try
        {
            using var client = new NamedPipeClientStream(".", pipeName, PipeDirection.InOut, PipeOptions.None);
            client.Connect(timeoutMs);
            connected = true;

            var payload = JsonSerializer.Serialize(new { type = "action", action }) + "\n";
            using var writer = new StreamWriter(client, Utf8NoBom, bufferSize: 1024, leaveOpen: true) { AutoFlush = true };
            writer.Write(payload);

            using var reader = new StreamReader(client, Utf8NoBom, detectEncodingFromByteOrderMarks: false, bufferSize: 1024, leaveOpen: true);
            var line = reader.ReadLine();
            if (string.IsNullOrWhiteSpace(line))
            {
                error = "Hushmark closed the pipe without an acknowledgement.";
                return false;
            }

            using var doc = JsonDocument.Parse(line);
            if (doc.RootElement.TryGetProperty("ok", out var okEl) && okEl.ValueKind == JsonValueKind.True)
            {
                return true;
            }

            error = doc.RootElement.TryGetProperty("error", out var errEl) && errEl.ValueKind == JsonValueKind.String
                ? errEl.GetString()
                : "Action failed.";
            return false;
        }
        catch (TimeoutException)
        {
            return false;
        }
        catch (IOException ex)
        {
            error = ex.Message;
            return false;
        }
        catch (JsonException ex)
        {
            error = ex.Message;
            return connected;
        }
    }

    public static bool LaunchWithAction(string action, out string? error)
    {
        error = null;
        var exe = ResolveExecutablePath();
        if (exe is null)
        {
            error = "Hushmark.exe not found. Set HUSHMARK_EXE or install Hushmark.";
            return false;
        }

        try
        {
            var psi = new ProcessStartInfo
            {
                FileName = exe,
                UseShellExecute = false
            };
            psi.ArgumentList.Add("--action");
            psi.ArgumentList.Add(action);
            Process.Start(psi);
            return true;
        }
        catch (Exception ex)
        {
            error = ex.Message;
            return false;
        }
    }

    private static string? ResolveExecutablePath()
    {
        var fromEnv = Environment.GetEnvironmentVariable("HUSHMARK_EXE");
        if (!string.IsNullOrWhiteSpace(fromEnv) && File.Exists(fromEnv))
        {
            return fromEnv;
        }

        var localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        var installed = Path.Combine(localAppData, "Programs", "Hushmark", "Hushmark.exe");
        return File.Exists(installed) ? installed : null;
    }
}
