namespace Loupedeck.HushmarkPlugin;

public class HushmarkApplication : ClientApplication
{
    public HushmarkApplication()
    {
    }

    protected override string GetProcessName() => "Hushmark";

    protected override string GetBundleName() => "";

    public override ClientApplicationStatus GetApplicationStatus() => ClientApplicationStatus.Unknown;
}
