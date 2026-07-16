using System;
using System.Collections.Generic;
using MediaBrowser.Controller.Net;
using MediaBrowser.Model.Services;

namespace Emby.LaosijiSubtitles
{
    [Authenticated]
    [Route("/LaosijiSubtitles/ItemInfo", "GET", Summary = "Gets Emby item subtitle context.")]
    public class GetLaosijiSubtitleItemInfo : IReturn<ItemInfoResponse>
    {
        public string ItemId { get; set; }
    }

    [Authenticated]
    [Route("/LaosijiSubtitles/Search", "GET", Summary = "Searches Thunder subtitles.")]
    [Route("/LaosijiSubtitles/Search", "POST", Summary = "Searches Thunder subtitles.")]
    public class SearchLaosijiSubtitles : IReturn<SubtitleSearchResponse>
    {
        public string ItemId { get; set; }

        public string Query { get; set; }
    }

    [Authenticated]
    [Route("/LaosijiSubtitles/DebugSearch", "GET", Summary = "Runs a subtitle search with diagnostics.")]
    [Route("/LaosijiSubtitles/DebugSearch", "POST", Summary = "Runs a subtitle search with diagnostics.")]
    public class DebugSearchLaosijiSubtitles : IReturn<SubtitleDebugSearchResponse>
    {
        public string ItemId { get; set; }

        public string Query { get; set; }
    }

    [Authenticated]
    [Route("/LaosijiSubtitles/Preview", "POST", Summary = "Downloads subtitle text for preview.")]
    public class PreviewLaosijiSubtitle : IReturn<SubtitlePreviewResponse>
    {
        public string Url { get; set; }

        public string Name { get; set; }

        public string Ext { get; set; }
    }

    [Authenticated]
    [Route("/LaosijiSubtitles/Local", "GET", Summary = "Lists local subtitle files beside the media file.")]
    public class GetLocalLaosijiSubtitles : IReturn<LocalSubtitleListResponse>
    {
        public string ItemId { get; set; }
    }

    [Authenticated]
    [Route("/LaosijiSubtitles/LocalPreview", "POST", Summary = "Reads a local subtitle file for preview.")]
    public class PreviewLocalLaosijiSubtitle : IReturn<SubtitlePreviewResponse>
    {
        public string ItemId { get; set; }

        public string FileName { get; set; }
    }

    [Authenticated]
    [Route("/LaosijiSubtitles/Download", "POST", Summary = "Downloads and saves a subtitle beside the media file.")]
    public class DownloadLaosijiSubtitle : IReturn<SubtitleDownloadResponse>
    {
        public string ItemId { get; set; }

        public string Url { get; set; }

        public string Name { get; set; }

        public string Ext { get; set; }

        public string LanguageCode { get; set; }

        public bool DeleteExisting { get; set; }
    }

    public class ItemInfoResponse : ApiResponse
    {
        public string ItemId { get; set; }

        public string Name { get; set; }

        public string Path { get; set; }

        public string FileName { get; set; }

        public string FileStem { get; set; }

        public string DetectedCode { get; set; }
    }

    public class SubtitleSearchResponse : ApiResponse
    {
        public string Query { get; set; }

        public string RequestUrl { get; set; }

        public int HttpStatusCode { get; set; }

        public int RawBodyLength { get; set; }

        public int ParsedItemCount { get; set; }

        public List<SubtitleSearchItem> Items { get; set; } = new List<SubtitleSearchItem>();
    }

    public class SubtitleDebugSearchResponse : ApiResponse
    {
        public string ItemId { get; set; }

        public string InputQuery { get; set; }

        public string Query { get; set; }

        public string RequestUrl { get; set; }

        public int HttpStatusCode { get; set; }

        public int RawBodyLength { get; set; }

        public string RawBodyPreview { get; set; }

        public int ParsedItemCount { get; set; }

        public List<SubtitleSearchItem> Items { get; set; } = new List<SubtitleSearchItem>();
    }

    public class SubtitleSearchItem
    {
        public string Name { get; set; }

        public string Url { get; set; }

        public string Ext { get; set; }

        public string Languages { get; set; }

        public int Score { get; set; }

        public int Source { get; set; }
    }

    public class LocalSubtitleListResponse : ApiResponse
    {
        public string FileStem { get; set; }

        public List<LocalSubtitleItem> Items { get; set; } = new List<LocalSubtitleItem>();
    }

    public class LocalSubtitleItem
    {
        public string FileName { get; set; }

        public string Ext { get; set; }

        public string LanguageCode { get; set; }

        public long SizeBytes { get; set; }

        public DateTime LastWriteTimeUtc { get; set; }

        public bool Previewable { get; set; }
    }

    public class SubtitlePreviewResponse : ApiResponse
    {
        public string Name { get; set; }

        public string Ext { get; set; }

        public string Text { get; set; }

        public bool Previewable { get; set; }
    }

    public class SubtitleDownloadResponse : ApiResponse
    {
        public string FileName { get; set; }

        public string FullPath { get; set; }

        public string LanguageCode { get; set; }

        public int DeletedSubtitleCount { get; set; }

        public List<string> DeletedSubtitleFiles { get; set; } = new List<string>();

        public bool RefreshTriggered { get; set; }
    }

    public class ApiResponse
    {
        public bool Success { get; set; } = true;

        public string Error { get; set; }

        public static T Fail<T>(string error)
            where T : ApiResponse, new()
        {
            return new T
            {
                Success = false,
                Error = error
            };
        }
    }
}
