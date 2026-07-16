using System;
using System.IO;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;

namespace Emby.LaosijiSubtitles
{
    internal sealed class MediaItemResolver
    {
        private readonly ILibraryManager _libraryManager;

        public MediaItemResolver(ILibraryManager libraryManager)
        {
            _libraryManager = libraryManager;
        }

        public BaseItem Resolve(string itemId)
        {
            if (string.IsNullOrWhiteSpace(itemId))
            {
                return null;
            }

            try
            {
                if (long.TryParse(itemId, out var internalId))
                {
                    var item = _libraryManager.GetItemById(internalId);
                    if (item != null)
                    {
                        return item;
                    }
                }
            }
            catch
            {
                // Some Emby builds use non-numeric public ids. Continue with the other lookup paths.
            }

            try
            {
                var internalId = _libraryManager.GetInternalId(itemId);
                if (internalId > 0)
                {
                    var item = _libraryManager.GetItemById(internalId);
                    if (item != null)
                    {
                        return item;
                    }
                }
            }
            catch
            {
            }

            try
            {
                if (Guid.TryParse(itemId, out var guid))
                {
                    return _libraryManager.GetItemById(guid);
                }
            }
            catch
            {
            }

            return null;
        }

        public ItemInfoResponse BuildInfo(string itemId)
        {
            var item = Resolve(itemId);
            if (item == null)
            {
                return ApiResponse.Fail<ItemInfoResponse>("未找到 Emby 媒体项目。");
            }

            var mediaPath = item.Path ?? string.Empty;
            var fileName = string.IsNullOrWhiteSpace(mediaPath) ? string.Empty : Path.GetFileName(mediaPath);
            var fileStem = string.IsNullOrWhiteSpace(mediaPath) ? string.Empty : Path.GetFileNameWithoutExtension(mediaPath);
            var detectedCode = CodeDetector.ExtractCode(item.Name, fileName, fileStem, mediaPath);

            return new ItemInfoResponse
            {
                ItemId = itemId,
                Name = item.Name,
                Path = mediaPath,
                FileName = fileName,
                FileStem = fileStem,
                DetectedCode = detectedCode
            };
        }
    }
}
