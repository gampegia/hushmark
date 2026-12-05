namespace Loupedeck.HushmarkPlugin;

public class HushmarkPlugin : Plugin
{
    public override bool UsesApplicationApiOnly => true;

    public override bool HasNoApplication => true;

    public HushmarkPlugin()
    {
        this.SupportedDevices = DeviceType.All;
    }

    public override void Load()
    {
        this.Log.Info("Hushmark plugin loaded");
    }

    public override void Unload()
    {
        this.Log.Info("Hushmark plugin unloaded");
    }
}
