using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using MediaBrowser.Common.Net;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Logging;
using MediaBrowser.Model.Serialization;
using MediaBrowser.Model.Services;

namespace Emby.LaosijiSubtitles
{
    public class SubtitleApiService : IService
    {
        private readonly MediaItemResolver _itemResolver;
        private readonly ThunderSubtitleClient _subtitleClient;
        private readonly ILogger _logger;
        private static readonly HashSet<string> SubtitleExts = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            ".srt", ".ass", ".ssa", ".vtt", ".sub", ".idx", ".smi", ".sami"
        };

        private static readonly HashSet<string> PreviewableLocalExts = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            ".srt", ".ass", ".ssa", ".vtt", ".smi", ".sami"
        };

        public SubtitleApiService(
            ILibraryManager libraryManager,
            IHttpClient httpClient,
            IJsonSerializer jsonSerializer,
            ILogManager logManager)
        {
            _itemResolver = new MediaItemResolver(libraryManager);
            _subtitleClient = new ThunderSubtitleClient(httpClient, jsonSerializer);
            _logger = logManager.GetLogger("LaosijiSubtitles");
        }

        public ItemInfoResponse Get(GetLaosijiSubtitleItemInfo request)
        {
            try
            {
                var response = _itemResolver.BuildInfo(request.ItemId);
                _logger.Info(
                    "ItemInfo. itemId={0}, name={1}, fileName={2}, detectedCode={3}",
                    response.ItemId,
                    response.Name,
                    response.FileName,
                    response.DetectedCode);
                return response;
            }
            catch (Exception ex)
            {
                _logger.Error("Failed to get item info: {0}", ex);
                return ApiResponse.Fail<ItemInfoResponse>(ex.Message);
            }
        }

        public SubtitleSearchResponse Get(SearchLaosijiSubtitles request)
        {
            return HandleSearch(request);
        }

        public SubtitleSearchResponse Post(SearchLaosijiSubtitles request)
        {
            return HandleSearch(request);
        }

        private SubtitleSearchResponse HandleSearch(SearchLaosijiSubtitles request)
        {
            try
            {
                var query = ResolveQuery(request.ItemId, request.Query);
                if (string.IsNullOrWhiteSpace(query))
                {
                    return ApiResponse.Fail<SubtitleSearchResponse>("No query could be resolved.");
                }

                _logger.Info("Search start. itemId={0}, inputQuery={1}, normalizedQuery={2}", request.ItemId, request.Query, query);
                var diagnostics = _subtitleClient.SearchWithDiagnosticsAsync(query).GetAwaiter().GetResult();
                LogDiagnostics("Search", diagnostics);

                return new SubtitleSearchResponse
                {
                    Query = diagnostics.Query,
                    RequestUrl = diagnostics.RequestUrl,
                    HttpStatusCode = diagnostics.HttpStatusCode,
                    RawBodyLength = diagnostics.RawBodyLength,
                    ParsedItemCount = diagnostics.ParsedItemCount,
                    Items = diagnostics.Items
                };
            }
            catch (Exception ex)
            {
                _logger.Error("Subtitle search failed: {0}", ex);
                return ApiResponse.Fail<SubtitleSearchResponse>(ex.Message);
            }
        }

        public SubtitleDebugSearchResponse Get(DebugSearchLaosijiSubtitles request)
        {
            return HandleDebugSearch(request);
        }

        public SubtitleDebugSearchResponse Post(DebugSearchLaosijiSubtitles request)
        {
            return HandleDebugSearch(request);
        }

        private SubtitleDebugSearchResponse HandleDebugSearch(DebugSearchLaosijiSubtitles request)
        {
            try
            {
                var query = ResolveQuery(request.ItemId, request.Query);
                if (string.IsNullOrWhiteSpace(query))
                {
                    return ApiResponse.Fail<SubtitleDebugSearchResponse>("No query could be resolved.");
                }

                _logger.Info("DebugSearch start. itemId={0}, inputQuery={1}, normalizedQuery={2}", request.ItemId, request.Query, query);
                var diagnostics = _subtitleClient.SearchWithDiagnosticsAsync(query).GetAwaiter().GetResult();
                LogDiagnostics("DebugSearch", diagnostics);

                return new SubtitleDebugSearchResponse
                {
                    ItemId = request.ItemId,
                    InputQuery = request.Query,
                    Query = diagnostics.Query,
                    RequestUrl = diagnostics.RequestUrl,
                    HttpStatusCode = diagnostics.HttpStatusCode,
                    RawBodyLength = diagnostics.RawBodyLength,
                    RawBodyPreview = diagnostics.RawBodyPreview,
                    ParsedItemCount = diagnostics.ParsedItemCount,
                    Items = diagnostics.Items
                };
            }
            catch (Exception ex)
            {
                _logger.Error("Debug subtitle search failed: {0}", ex);
                return ApiResponse.Fail<SubtitleDebugSearchResponse>(ex.Message);
            }
        }

        public SubtitlePreviewResponse Post(PreviewLaosijiSubtitle request)
        {
            try
            {
                _logger.Info("Preview start. name={0}, ext={1}, url={2}", request.Name, request.Ext, request.Url);
                var response = _subtitleClient.PreviewAsync(request.Url, request.Name, request.Ext).GetAwaiter().GetResult();
                response.Success = true;
                _logger.Info("Preview done. name={0}, ext={1}, previewable={2}, textLength={3}", response.Name, response.Ext, response.Previewable, response.Text?.Length ?? 0);
                return response;
            }
            catch (Exception ex)
            {
                _logger.Error("Subtitle preview failed: {0}", ex);
                return ApiResponse.Fail<SubtitlePreviewResponse>(ex.Message);
            }
        }

        public LocalSubtitleListResponse Get(GetLocalLaosijiSubtitles request)
        {
            try
            {
                var context = ResolveLocalSubtitleContext(request.ItemId);
                var items = Directory.EnumerateFiles(context.Directory)
                    .Where(file => SubtitleExts.Contains(Path.GetExtension(file)))
                    .Where(file => MatchesSubtitleStem(Path.GetFileNameWithoutExtension(file), context.MediaStem))
                    .Select(file => BuildLocalSubtitleItem(file, context.MediaStem))
                    .OrderBy(item => item.FileName, StringComparer.OrdinalIgnoreCase)
                    .ToList();

                _logger.Info("Local subtitles listed. itemId={0}, stem={1}, count={2}", request.ItemId, context.MediaStem, items.Count);
                return new LocalSubtitleListResponse
                {
                    FileStem = context.MediaStem,
                    Items = items
                };
            }
            catch (Exception ex)
            {
                _logger.Error("Local subtitle list failed: {0}", ex);
                return ApiResponse.Fail<LocalSubtitleListResponse>(ex.Message);
            }
        }

        public SubtitlePreviewResponse Post(PreviewLocalLaosijiSubtitle request)
        {
            try
            {
                var context = ResolveLocalSubtitleContext(request.ItemId);
                var fileName = Path.GetFileName(request.FileName ?? string.Empty);
                if (string.IsNullOrWhiteSpace(fileName))
                {
                    return ApiResponse.Fail<SubtitlePreviewResponse>("Local subtitle file name is required.");
                }

                var fullPath = Path.GetFullPath(Path.Combine(context.Directory, fileName));
                if (!IsPathInDirectory(fullPath, context.Directory))
                {
                    return ApiResponse.Fail<SubtitlePreviewResponse>("Local subtitle file path is invalid.");
                }

                if (!File.Exists(fullPath))
                {
                    return ApiResponse.Fail<SubtitlePreviewResponse>($"Local subtitle file was not found: {fileName}");
                }

                var ext = Path.GetExtension(fullPath);
                if (!SubtitleExts.Contains(ext) || !MatchesSubtitleStem(Path.GetFileNameWithoutExtension(fullPath), context.MediaStem))
                {
                    return ApiResponse.Fail<SubtitlePreviewResponse>("Local subtitle file does not match the current media item.");
                }

                var normalizedExt = ext.TrimStart('.').ToLowerInvariant();
                if (!PreviewableLocalExts.Contains(ext))
                {
                    return new SubtitlePreviewResponse
                    {
                        Name = fileName,
                        Ext = normalizedExt,
                        Previewable = false,
                        Text = string.Empty
                    };
                }

                var bytes = ReadFileBytes(fullPath, 1024 * 1024);
                var text = DecodeLocalSubtitleText(bytes);
                _logger.Info("Local subtitle preview done. itemId={0}, file={1}, ext={2}, textLength={3}", request.ItemId, fileName, normalizedExt, text?.Length ?? 0);
                return new SubtitlePreviewResponse
                {
                    Name = fileName,
                    Ext = normalizedExt,
                    Previewable = true,
                    Text = text
                };
            }
            catch (Exception ex)
            {
                _logger.Error("Local subtitle preview failed: {0}", ex);
                return ApiResponse.Fail<SubtitlePreviewResponse>(ex.Message);
            }
        }

        public SubtitleDownloadResponse Post(DownloadLaosijiSubtitle request)
        {
            try
            {
                var item = _itemResolver.Resolve(request.ItemId);
                if (item == null)
                {
                    return ApiResponse.Fail<SubtitleDownloadResponse>("Emby item was not found.");
                }

                var mediaPath = item.Path ?? string.Empty;
                var directory = Path.GetDirectoryName(mediaPath);
                if (string.IsNullOrWhiteSpace(mediaPath) || string.IsNullOrWhiteSpace(directory))
                {
                    return ApiResponse.Fail<SubtitleDownloadResponse>("The media item does not have a writable file path.");
                }

                if (mediaPath.Contains("://"))
                {
                    return ApiResponse.Fail<SubtitleDownloadResponse>("The media path is a URL, so a sibling subtitle cannot be saved.");
                }

                if (!Directory.Exists(directory))
                {
                    return ApiResponse.Fail<SubtitleDownloadResponse>($"The media directory does not exist or is not accessible: {directory}");
                }

                var ext = ThunderSubtitleClient.NormalizeExt(request.Ext, request.Name, request.Url);
                if (string.IsNullOrWhiteSpace(ext))
                {
                    ext = "srt";
                }

                var language = NormalizeLanguageCode(request.LanguageCode);
                var mediaStem = Path.GetFileNameWithoutExtension(mediaPath);
                if (string.IsNullOrWhiteSpace(mediaStem))
                {
                    mediaStem = SanitizeFileName(item.Name);
                }

                var fileName = $"{mediaStem}.{language}.{ext}";
                var destination = Path.Combine(directory, fileName);
                _logger.Info("Download start. itemId={0}, mediaPath={1}, target={2}, url={3}", request.ItemId, mediaPath, destination, request.Url);

                var bytes = _subtitleClient.DownloadBytesAsync(request.Url).GetAwaiter().GetResult();
                var deletedFiles = request.DeleteExisting
                    ? DeleteExistingSubtitleFiles(directory, mediaStem)
                    : new List<string>();
                if (deletedFiles.Count > 0)
                {
                    _logger.Info("Deleted existing subtitles before save. count={0}, files={1}", deletedFiles.Count, string.Join(", ", deletedFiles));
                }

                File.WriteAllBytes(destination, bytes);
                _logger.Info("Download saved. target={0}, bytes={1}", destination, bytes?.Length ?? 0);

                var refreshTriggered = false;
                try
                {
                    item.RefreshMetadata(CancellationToken.None).GetAwaiter().GetResult();
                    refreshTriggered = true;
                }
                catch (Exception refreshEx)
                {
                    _logger.Warn("Subtitle was saved, but metadata refresh failed: {0}", refreshEx.Message);
                }

                return new SubtitleDownloadResponse
                {
                    FileName = fileName,
                    FullPath = destination,
                    LanguageCode = language,
                    DeletedSubtitleCount = deletedFiles.Count,
                    DeletedSubtitleFiles = deletedFiles,
                    RefreshTriggered = refreshTriggered
                };
            }
            catch (Exception ex)
            {
                _logger.Error("Subtitle download failed: {0}", ex);
                return ApiResponse.Fail<SubtitleDownloadResponse>(ex.Message);
            }
        }

        private string ResolveQuery(string itemId, string inputQuery)
        {
            var query = inputQuery;
            if (string.IsNullOrWhiteSpace(query) && !string.IsNullOrWhiteSpace(itemId))
            {
                var itemInfo = _itemResolver.BuildInfo(itemId);
                query = itemInfo.DetectedCode;
                _logger.Info("Resolved query from item. itemId={0}, fileName={1}, detectedCode={2}", itemId, itemInfo.FileName, itemInfo.DetectedCode);
            }

            return CodeDetector.NormalizeCode(query);
        }

        private static List<string> DeleteExistingSubtitleFiles(string directory, string mediaStem)
        {
            var deleted = new List<string>();
            if (string.IsNullOrWhiteSpace(directory) || string.IsNullOrWhiteSpace(mediaStem))
            {
                return deleted;
            }

            foreach (var file in Directory.EnumerateFiles(directory))
            {
                var ext = Path.GetExtension(file);
                if (!SubtitleExts.Contains(ext))
                {
                    continue;
                }

                var stem = Path.GetFileNameWithoutExtension(file);
                if (!MatchesSubtitleStem(stem, mediaStem))
                {
                    continue;
                }

                File.Delete(file);
                deleted.Add(Path.GetFileName(file));
            }

            return deleted;
        }

        private static bool MatchesSubtitleStem(string subtitleStem, string mediaStem)
        {
            return string.Equals(subtitleStem, mediaStem, StringComparison.OrdinalIgnoreCase)
                || subtitleStem.StartsWith(mediaStem + ".", StringComparison.OrdinalIgnoreCase);
        }

        private LocalSubtitleContext ResolveLocalSubtitleContext(string itemId)
        {
            var item = _itemResolver.Resolve(itemId);
            if (item == null)
            {
                throw new InvalidOperationException("Emby item was not found.");
            }

            var mediaPath = item.Path ?? string.Empty;
            var directory = Path.GetDirectoryName(mediaPath);
            if (string.IsNullOrWhiteSpace(mediaPath) || string.IsNullOrWhiteSpace(directory))
            {
                throw new InvalidOperationException("The media item does not have a readable file path.");
            }

            if (mediaPath.Contains("://"))
            {
                throw new InvalidOperationException("The media path is a URL, so local sibling subtitles cannot be listed.");
            }

            if (!Directory.Exists(directory))
            {
                throw new InvalidOperationException($"The media directory does not exist or is not accessible: {directory}");
            }

            var mediaStem = Path.GetFileNameWithoutExtension(mediaPath);
            if (string.IsNullOrWhiteSpace(mediaStem))
            {
                mediaStem = SanitizeFileName(item.Name);
            }

            return new LocalSubtitleContext
            {
                Directory = Path.GetFullPath(directory),
                MediaStem = mediaStem
            };
        }

        private static LocalSubtitleItem BuildLocalSubtitleItem(string file, string mediaStem)
        {
            var info = new FileInfo(file);
            var extWithDot = info.Extension ?? string.Empty;
            var stem = Path.GetFileNameWithoutExtension(info.Name);
            var language = string.Empty;
            if (stem.Length > mediaStem.Length && stem.StartsWith(mediaStem + ".", StringComparison.OrdinalIgnoreCase))
            {
                language = stem.Substring(mediaStem.Length + 1);
            }

            return new LocalSubtitleItem
            {
                FileName = info.Name,
                Ext = extWithDot.TrimStart('.').ToLowerInvariant(),
                LanguageCode = language,
                SizeBytes = info.Exists ? info.Length : 0,
                LastWriteTimeUtc = info.Exists ? info.LastWriteTimeUtc : DateTime.MinValue,
                Previewable = PreviewableLocalExts.Contains(extWithDot)
            };
        }

        private static bool IsPathInDirectory(string fullPath, string directory)
        {
            var normalizedDirectory = Path.GetFullPath(directory)
                .TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar)
                + Path.DirectorySeparatorChar;
            var normalizedPath = Path.GetFullPath(fullPath);
            return normalizedPath.StartsWith(normalizedDirectory, StringComparison.OrdinalIgnoreCase);
        }

        private static byte[] ReadFileBytes(string path, int maxBytes)
        {
            var info = new FileInfo(path);
            if (info.Length > maxBytes)
            {
                throw new InvalidOperationException("Local subtitle file is too large to preview.");
            }

            return File.ReadAllBytes(path);
        }

        private static string DecodeLocalSubtitleText(byte[] bytes)
        {
            if (bytes == null || bytes.Length == 0)
            {
                return string.Empty;
            }

            if (bytes.Length >= 3 && bytes[0] == 0xEF && bytes[1] == 0xBB && bytes[2] == 0xBF)
            {
                return Encoding.UTF8.GetString(bytes, 3, bytes.Length - 3);
            }

            if (bytes.Length >= 2 && bytes[0] == 0xFF && bytes[1] == 0xFE)
            {
                return Encoding.Unicode.GetString(bytes, 2, bytes.Length - 2);
            }

            if (bytes.Length >= 2 && bytes[0] == 0xFE && bytes[1] == 0xFF)
            {
                return Encoding.BigEndianUnicode.GetString(bytes, 2, bytes.Length - 2);
            }

            try
            {
                return new UTF8Encoding(false, true).GetString(bytes);
            }
            catch (DecoderFallbackException)
            {
                return Encoding.Default.GetString(bytes);
            }
        }

        private sealed class LocalSubtitleContext
        {
            public string Directory { get; set; }

            public string MediaStem { get; set; }
        }

        private void LogDiagnostics(string label, ThunderSearchDiagnostics diagnostics)
        {
            _logger.Info(
                "{0} done. query={1}, url={2}, http={3}, bodyLength={4}, parsedItems={5}, resultItems={6}",
                label,
                diagnostics.Query,
                diagnostics.RequestUrl,
                diagnostics.HttpStatusCode,
                diagnostics.RawBodyLength,
                diagnostics.ParsedItemCount,
                diagnostics.Items?.Count ?? 0);

            if ((diagnostics.Items == null || diagnostics.Items.Count == 0) && !string.IsNullOrWhiteSpace(diagnostics.RawBodyPreview))
            {
                _logger.Warn("{0} returned no items. Body preview: {1}", label, diagnostics.RawBodyPreview);
            }
        }

        private static string NormalizeLanguageCode(string languageCode)
        {
            var code = (languageCode ?? string.Empty).Trim().ToLowerInvariant();
            if (code.Length == 0)
            {
                return "chs";
            }

            var allowed = code.Where(c => c >= 'a' && c <= 'z' || c >= '0' && c <= '9' || c == '-')
                .Take(12)
                .ToArray();
            code = new string(allowed);
            return code.Length == 0 ? "chs" : code;
        }

        private static string SanitizeFileName(string value)
        {
            value = string.IsNullOrWhiteSpace(value) ? "subtitle" : value.Trim();
            foreach (var invalid in Path.GetInvalidFileNameChars())
            {
                value = value.Replace(invalid, '_');
            }

            return value;
        }
    }
}
