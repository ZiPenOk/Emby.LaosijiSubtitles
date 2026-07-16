using System;
using MediaBrowser.Common.Configuration;
using MediaBrowser.Common.Plugins;
using MediaBrowser.Model.Plugins;
using MediaBrowser.Model.Serialization;

namespace Emby.LaosijiSubtitles
{
    public class Plugin : BasePlugin<BasePluginConfiguration>
    {
        public Plugin(IApplicationPaths applicationPaths, IXmlSerializer xmlSerializer)
            : base(applicationPaths, xmlSerializer)
        {
            Instance = this;
        }

        public static Plugin Instance { get; private set; }

        public override Guid Id => new Guid("9F35A8D6-CC53-4FA5-A10F-0F5F879D3C0B");

        public override string Name => "Laosiji Subtitles";

        public override string Description =>
            "Search Thunder subtitles from the Emby item page, preview them, save beside the media file, and refresh the item.";
    }
}
