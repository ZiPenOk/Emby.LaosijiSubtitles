using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Net;
using System.Text;
using System.Threading.Tasks;
using MediaBrowser.Common.Net;
using MediaBrowser.Model.Serialization;

namespace Emby.LaosijiSubtitles
{
    internal sealed class ThunderSubtitleClient
    {
        private const string ApiUrl = "https://api-shoulei-ssl.xunlei.com/oracle/subtitle";
        private static readonly HashSet<string> PreviewExts = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "ass", "srt", "ssa", "vtt"
        };

        private readonly IHttpClient _httpClient;
        private readonly IJsonSerializer _jsonSerializer;

        public ThunderSubtitleClient(IHttpClient httpClient, IJsonSerializer jsonSerializer)
        {
            _httpClient = httpClient;
            _jsonSerializer = jsonSerializer;
        }

        public async Task<List<SubtitleSearchItem>> SearchAsync(string query)
        {
            return (await SearchWithDiagnosticsAsync(query).ConfigureAwait(false)).Items;
        }

        public async Task<ThunderSearchDiagnostics> SearchWithDiagnosticsAsync(string query)
        {
            var normalized = CodeDetector.NormalizeCode(query);
            if (string.IsNullOrWhiteSpace(normalized))
            {
                return new ThunderSearchDiagnostics
                {
                    Query = normalized,
                    Items = new List<SubtitleSearchItem>()
                };
            }

            var url = BuildSearchUrl(normalized);
            var response = await GetSearchResponseAsync(url).ConfigureAwait(false);

            if (response.StatusCode != HttpStatusCode.OK)
            {
                throw new InvalidOperationException($"Subtitle source returned HTTP {(int)response.StatusCode}.");
            }

            string body;
            using (var reader = new StreamReader(response.Content, Encoding.UTF8, true, 4096, false))
            {
                body = await reader.ReadToEndAsync().ConfigureAwait(false);
            }

            var sourceItems = ExtractSubtitleItems(body);
            var items = BuildSearchItems(normalized, sourceItems);
            return new ThunderSearchDiagnostics
            {
                Query = normalized,
                RequestUrl = url,
                HttpStatusCode = (int)response.StatusCode,
                RawBodyLength = body?.Length ?? 0,
                RawBodyPreview = Limit(body, 6000),
                ParsedItemCount = sourceItems.Count,
                Items = items
            };
        }

        public static string BuildSearchUrl(string normalizedQuery)
        {
            return $"{ApiUrl}?gcid=&cid=&name={Uri.EscapeDataString(normalizedQuery ?? string.Empty)}";
        }

        public async Task<SubtitlePreviewResponse> PreviewAsync(string url, string name, string ext)
        {
            ext = NormalizeExt(ext, name, url);
            if (!PreviewExts.Contains(ext))
            {
                return new SubtitlePreviewResponse
                {
                    Name = name,
                    Ext = ext,
                    Previewable = false,
                    Text = string.Empty
                };
            }

            var bytes = await DownloadBytesAsync(url, 1024 * 512).ConfigureAwait(false);
            return new SubtitlePreviewResponse
            {
                Name = name,
                Ext = ext,
                Previewable = true,
                Text = DecodeSubtitleText(bytes)
            };
        }

        public Task<byte[]> DownloadBytesAsync(string url)
        {
            return DownloadBytesAsync(url, 1024 * 1024 * 32);
        }

        public async Task<byte[]> DownloadBytesAsync(string url, int maxBytes)
        {
            ValidateDownloadUrl(url);
            var response = await _httpClient.GetResponse(new HttpRequestOptions
            {
                Url = url,
                UserAgent = "Emby.LaosijiSubtitles",
                TimeoutMs = 30000,
                AcceptHeader = "*/*"
            }).ConfigureAwait(false);

            if (response.StatusCode != HttpStatusCode.OK)
            {
                throw new InvalidOperationException($"Subtitle download returned HTTP {(int)response.StatusCode}.");
            }

            using (var memory = new MemoryStream())
            {
                var buffer = new byte[81920];
                int read;
                while ((read = await response.Content.ReadAsync(buffer, 0, buffer.Length).ConfigureAwait(false)) > 0)
                {
                    memory.Write(buffer, 0, read);
                    if (memory.Length > maxBytes)
                    {
                        throw new InvalidOperationException("Subtitle file is too large.");
                    }
                }

                return memory.ToArray();
            }
        }

        public static string NormalizeExt(string ext, string name, string url)
        {
            ext = (ext ?? string.Empty).Trim().TrimStart('.').ToLowerInvariant();
            if (ext.Length > 0)
            {
                return SanitizeExt(ext);
            }

            ext = ExtractExt(name);
            if (ext.Length > 0)
            {
                return ext;
            }

            return ExtractExt(url);
        }

        public static string SanitizeExt(string ext)
        {
            var chars = (ext ?? string.Empty)
                .Trim()
                .TrimStart('.')
                .ToLowerInvariant()
                .Where(c => c >= 'a' && c <= 'z' || c >= '0' && c <= '9')
                .Take(8)
                .ToArray();
            return new string(chars);
        }

        public static void ValidateDownloadUrl(string url)
        {
            if (!Uri.TryCreate(url, UriKind.Absolute, out var uri))
            {
                throw new InvalidOperationException("Invalid subtitle URL.");
            }

            if (!string.Equals(uri.Scheme, Uri.UriSchemeHttp, StringComparison.OrdinalIgnoreCase)
                && !string.Equals(uri.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase))
            {
                throw new InvalidOperationException("Only HTTP/HTTPS subtitle URLs are allowed.");
            }
        }

        private async Task<HttpResponseInfo> GetSearchResponseAsync(string url)
        {
            return await _httpClient.GetResponse(new HttpRequestOptions
            {
                Url = url,
                UserAgent = "Emby.LaosijiSubtitles",
                TimeoutMs = 30000,
                AcceptHeader = "application/json, text/plain, */*"
            }).ConfigureAwait(false);
        }

        private List<ThunderSubtitleSourceItem> ExtractSubtitleItems(string body)
        {
            if (string.IsNullOrWhiteSpace(body))
            {
                return new List<ThunderSubtitleSourceItem>();
            }

            try
            {
                var root = _jsonSerializer.DeserializeFromString<ThunderSubtitleRoot>(body);
                var direct = root?.Data ?? root?.data;
                if (direct != null && direct.Count > 0)
                {
                    return direct;
                }
            }
            catch
            {
                // Continue with shape-aware extraction below.
            }

            var candidates = new[]
            {
                new[] { "data" },
                new[] { "data", "list" },
                new[] { "data", "sublist" },
                new[] { "list" },
                new[] { "sublist" },
                new[] { "result", "list" }
            };

            foreach (var path in candidates)
            {
                var arrayJson = FindArrayByPath(body, path);
                if (string.IsNullOrWhiteSpace(arrayJson))
                {
                    continue;
                }

                var items = DeserializeSubtitleArray(arrayJson);
                if (items.Count > 0)
                {
                    return items;
                }
            }

            return new List<ThunderSubtitleSourceItem>();
        }

        private List<ThunderSubtitleSourceItem> DeserializeSubtitleArray(string arrayJson)
        {
            try
            {
                var items = _jsonSerializer.DeserializeFromString<List<ThunderSubtitleSourceItem>>(arrayJson);
                if (items != null && items.Count > 0)
                {
                    return items;
                }
            }
            catch
            {
            }

            return ParseSubtitleArrayManually(arrayJson);
        }

        private static List<SubtitleSearchItem> BuildSearchItems(string normalized, List<ThunderSubtitleSourceItem> sourceItems)
        {
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var result = new List<SubtitleSearchItem>();

            foreach (var source in sourceItems)
            {
                var subtitleUrl = source.GetUrl();
                if (string.IsNullOrWhiteSpace(subtitleUrl))
                {
                    continue;
                }

                var name = source.GetName();
                var ext = NormalizeExt(source.GetExt(), name, subtitleUrl);
                var key = $"{subtitleUrl}|{name}";
                if (!seen.Add(key))
                {
                    continue;
                }

                result.Add(new SubtitleSearchItem
                {
                    Name = string.IsNullOrWhiteSpace(name) ? $"{normalized}.{(ext.Length == 0 ? "srt" : ext)}" : name,
                    Url = subtitleUrl,
                    Ext = ext,
                    Languages = source.GetLanguages(),
                    Score = source.Score,
                    Source = source.Source
                });
            }

            return result;
        }

        private static List<ThunderSubtitleSourceItem> ParseSubtitleArrayManually(string arrayJson)
        {
            var items = new List<ThunderSubtitleSourceItem>();
            foreach (var objectJson in EnumerateObjectJson(arrayJson))
            {
                var item = new ThunderSubtitleSourceItem
                {
                    Gcid = ReadStringProperty(objectJson, "gcid"),
                    Cid = ReadStringProperty(objectJson, "cid"),
                    Url = ReadStringProperty(objectJson, "url"),
                    Link = ReadStringProperty(objectJson, "link"),
                    download_url = ReadStringProperty(objectJson, "download_url"),
                    file_url = ReadStringProperty(objectJson, "file_url"),
                    surl = ReadStringProperty(objectJson, "surl"),
                    Ext = ReadStringProperty(objectJson, "ext"),
                    Format = ReadStringProperty(objectJson, "format"),
                    file_type = ReadStringProperty(objectJson, "file_type"),
                    Name = FirstNonEmpty(
                        ReadStringProperty(objectJson, "name"),
                        ReadStringProperty(objectJson, "filename"),
                        ReadStringProperty(objectJson, "sname"),
                        ReadStringProperty(objectJson, "title"),
                        ReadStringProperty(objectJson, "file_name")),
                    Languages = ReadStringArrayProperty(objectJson, "languages"),
                    Score = ReadIntProperty(objectJson, "score"),
                    Source = ReadIntProperty(objectJson, "source")
                };

                if (!string.IsNullOrWhiteSpace(item.GetUrl()))
                {
                    items.Add(item);
                }
            }

            return items;
        }

        private static IEnumerable<string> EnumerateObjectJson(string arrayJson)
        {
            if (string.IsNullOrWhiteSpace(arrayJson))
            {
                yield break;
            }

            var inString = false;
            var escaped = false;
            var depth = 0;
            var start = -1;
            for (var i = 0; i < arrayJson.Length; i++)
            {
                var c = arrayJson[i];
                if (inString)
                {
                    if (escaped)
                    {
                        escaped = false;
                    }
                    else if (c == '\\')
                    {
                        escaped = true;
                    }
                    else if (c == '"')
                    {
                        inString = false;
                    }
                    continue;
                }

                if (c == '"')
                {
                    inString = true;
                    continue;
                }

                if (c == '{')
                {
                    if (depth == 0)
                    {
                        start = i;
                    }
                    depth++;
                }
                else if (c == '}')
                {
                    depth--;
                    if (depth == 0 && start >= 0)
                    {
                        yield return arrayJson.Substring(start, i - start + 1);
                        start = -1;
                    }
                }
            }
        }

        private static string FindArrayByPath(string json, params string[] path)
        {
            var current = json;
            for (var i = 0; i < path.Length; i++)
            {
                var value = FindPropertyValue(current, path[i]);
                if (value.Json.Length == 0)
                {
                    return string.Empty;
                }

                if (i == path.Length - 1)
                {
                    return value.Kind == '[' ? value.Json : string.Empty;
                }

                if (value.Kind != '{')
                {
                    return string.Empty;
                }

                current = value.Json;
            }

            return string.Empty;
        }

        private static JsonSlice FindPropertyValue(string json, string propertyName)
        {
            var depth = 0;
            for (var i = 0; i < json.Length; i++)
            {
                var c = json[i];
                if (c == '"')
                {
                    var keyStart = i + 1;
                    var keyEnd = FindStringEnd(json, keyStart);
                    if (keyEnd < 0)
                    {
                        return JsonSlice.Empty;
                    }

                    if (depth == 1)
                    {
                        var key = json.Substring(keyStart, keyEnd - keyStart);
                        var colon = SkipWhitespace(json, keyEnd + 1);
                        if (colon < json.Length && json[colon] == ':' && string.Equals(key, propertyName, StringComparison.OrdinalIgnoreCase))
                        {
                            var valueStart = SkipWhitespace(json, colon + 1);
                            if (valueStart >= json.Length)
                            {
                                return JsonSlice.Empty;
                            }

                            var valueEnd = FindValueEnd(json, valueStart);
                            if (valueEnd <= valueStart)
                            {
                                return JsonSlice.Empty;
                            }

                            return new JsonSlice(json.Substring(valueStart, valueEnd - valueStart), json[valueStart]);
                        }
                    }

                    i = keyEnd;
                    continue;
                }

                if (c == '{' || c == '[')
                {
                    depth++;
                }
                else if (c == '}' || c == ']')
                {
                    depth--;
                }
            }

            return JsonSlice.Empty;
        }

        private static int FindStringEnd(string json, int start)
        {
            var escaped = false;
            for (var i = start; i < json.Length; i++)
            {
                if (escaped)
                {
                    escaped = false;
                    continue;
                }

                if (json[i] == '\\')
                {
                    escaped = true;
                    continue;
                }

                if (json[i] == '"')
                {
                    return i;
                }
            }

            return -1;
        }

        private static int FindValueEnd(string json, int start)
        {
            var first = json[start];
            if (first == '{' || first == '[')
            {
                return FindCompositeEnd(json, start);
            }

            if (first == '"')
            {
                var end = FindStringEnd(json, start + 1);
                return end < 0 ? json.Length : end + 1;
            }

            var i = start;
            while (i < json.Length && json[i] != ',' && json[i] != '}' && json[i] != ']')
            {
                i++;
            }

            return i;
        }

        private static int FindCompositeEnd(string json, int start)
        {
            var depth = 0;
            var inString = false;
            var escaped = false;
            for (var i = start; i < json.Length; i++)
            {
                var c = json[i];
                if (inString)
                {
                    if (escaped)
                    {
                        escaped = false;
                    }
                    else if (c == '\\')
                    {
                        escaped = true;
                    }
                    else if (c == '"')
                    {
                        inString = false;
                    }
                    continue;
                }

                if (c == '"')
                {
                    inString = true;
                    continue;
                }

                if (c == '{' || c == '[')
                {
                    depth++;
                }
                else if (c == '}' || c == ']')
                {
                    depth--;
                    if (depth == 0)
                    {
                        return i + 1;
                    }
                }
            }

            return json.Length;
        }

        private static int SkipWhitespace(string json, int start)
        {
            while (start < json.Length && char.IsWhiteSpace(json[start]))
            {
                start++;
            }

            return start;
        }

        private static string ReadStringProperty(string objectJson, string propertyName)
        {
            var value = FindPropertyValue(objectJson, propertyName);
            if (value.Json.Length == 0)
            {
                return string.Empty;
            }

            return value.Kind == '"' ? DecodeJsonString(value.Json) : value.Json.Trim();
        }

        private static string[] ReadStringArrayProperty(string objectJson, string propertyName)
        {
            var value = FindPropertyValue(objectJson, propertyName);
            if (value.Kind != '[')
            {
                return null;
            }

            var items = new List<string>();
            var depth = 0;
            for (var i = 0; i < value.Json.Length; i++)
            {
                var c = value.Json[i];
                if (c == '[')
                {
                    depth++;
                    continue;
                }

                if (c == ']')
                {
                    depth--;
                    continue;
                }

                if (depth == 1 && c == '"')
                {
                    var end = FindStringEnd(value.Json, i + 1);
                    if (end < 0)
                    {
                        break;
                    }

                    items.Add(DecodeJsonString(value.Json.Substring(i, end - i + 1)));
                    i = end;
                }
            }

            return items.ToArray();
        }

        private static int ReadIntProperty(string objectJson, string propertyName)
        {
            var value = FindPropertyValue(objectJson, propertyName);
            return int.TryParse(value.Json.Trim(), out var result) ? result : 0;
        }

        private static string DecodeJsonString(string quoted)
        {
            if (string.IsNullOrEmpty(quoted))
            {
                return string.Empty;
            }

            var start = quoted[0] == '"' ? 1 : 0;
            var end = quoted.Length > start && quoted[quoted.Length - 1] == '"' ? quoted.Length - 1 : quoted.Length;
            var builder = new StringBuilder(end - start);
            for (var i = start; i < end; i++)
            {
                var c = quoted[i];
                if (c != '\\' || i + 1 >= end)
                {
                    builder.Append(c);
                    continue;
                }

                var escaped = quoted[++i];
                switch (escaped)
                {
                    case '"':
                    case '\\':
                    case '/':
                        builder.Append(escaped);
                        break;
                    case 'b':
                        builder.Append('\b');
                        break;
                    case 'f':
                        builder.Append('\f');
                        break;
                    case 'n':
                        builder.Append('\n');
                        break;
                    case 'r':
                        builder.Append('\r');
                        break;
                    case 't':
                        builder.Append('\t');
                        break;
                    case 'u':
                        if (i + 4 < end && int.TryParse(quoted.Substring(i + 1, 4), NumberStyles.HexNumber, CultureInfo.InvariantCulture, out var codePoint))
                        {
                            builder.Append((char)codePoint);
                            i += 4;
                        }
                        break;
                    default:
                        builder.Append(escaped);
                        break;
                }
            }

            return builder.ToString();
        }

        private static string DecodeSubtitleText(byte[] bytes)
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

            return Encoding.UTF8.GetString(bytes);
        }

        private static string ExtractExt(string value)
        {
            if (string.IsNullOrWhiteSpace(value))
            {
                return string.Empty;
            }

            try
            {
                var path = value;
                if (Uri.TryCreate(value, UriKind.Absolute, out var uri))
                {
                    path = uri.AbsolutePath;
                }

                return SanitizeExt(Path.GetExtension(path));
            }
            catch
            {
                return string.Empty;
            }
        }

        private static string FirstNonEmpty(params string[] values)
        {
            foreach (var value in values)
            {
                if (!string.IsNullOrWhiteSpace(value))
                {
                    return value;
                }
            }

            return string.Empty;
        }

        private static string Limit(string value, int maxLength)
        {
            if (string.IsNullOrEmpty(value))
            {
                return string.Empty;
            }

            return value.Length <= maxLength ? value : value.Substring(0, maxLength);
        }

        private readonly struct JsonSlice
        {
            public JsonSlice(string json, char kind)
            {
                Json = json;
                Kind = kind;
            }

            public static JsonSlice Empty => new JsonSlice(string.Empty, '\0');

            public string Json { get; }

            public char Kind { get; }
        }
    }

    public sealed class ThunderSearchDiagnostics
    {
        public string Query { get; set; }

        public string RequestUrl { get; set; }

        public int HttpStatusCode { get; set; }

        public int RawBodyLength { get; set; }

        public string RawBodyPreview { get; set; }

        public int ParsedItemCount { get; set; }

        public List<SubtitleSearchItem> Items { get; set; } = new List<SubtitleSearchItem>();
    }

    public sealed class ThunderSubtitleRoot
    {
        public int Code { get; set; }

        public List<ThunderSubtitleSourceItem> Data { get; set; }

        public List<ThunderSubtitleSourceItem> data { get; set; }

        public string Result { get; set; }
    }

    public sealed class ThunderSubtitleSourceItem
    {
        public string Gcid { get; set; }

        public string Cid { get; set; }

        public string Url { get; set; }

        public string url { get; set; }

        public string Link { get; set; }

        public string link { get; set; }

        public string download_url { get; set; }

        public string file_url { get; set; }

        public string surl { get; set; }

        public string Ext { get; set; }

        public string ext { get; set; }

        public string Format { get; set; }

        public string format { get; set; }

        public string file_type { get; set; }

        public string Name { get; set; }

        public string name { get; set; }

        public string Filename { get; set; }

        public string filename { get; set; }

        public string Sname { get; set; }

        public string sname { get; set; }

        public string Title { get; set; }

        public string title { get; set; }

        public string file_name { get; set; }

        public string[] Languages { get; set; }

        public string[] languages { get; set; }

        public int Source { get; set; }

        public int Score { get; set; }

        public string GetUrl()
        {
            return First(Url, url, Link, link, download_url, file_url, surl);
        }

        public string GetName()
        {
            return First(Name, name, Filename, filename, Sname, sname, Title, title, file_name);
        }

        public string GetExt()
        {
            return First(Ext, ext, Format, format, file_type);
        }

        public string GetLanguages()
        {
            var langs = Languages ?? languages;
            return langs == null ? string.Empty : string.Join(",", langs.Where(item => !string.IsNullOrWhiteSpace(item)));
        }

        private static string First(params string[] values)
        {
            foreach (var value in values)
            {
                if (!string.IsNullOrWhiteSpace(value))
                {
                    return value.Trim();
                }
            }

            return string.Empty;
        }
    }
}
