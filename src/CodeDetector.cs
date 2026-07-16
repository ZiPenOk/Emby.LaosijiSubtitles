using System;
using System.Text.RegularExpressions;

namespace Emby.LaosijiSubtitles
{
    internal static class CodeDetector
    {
        private static readonly string[] IgnorePrefixes =
        {
            "FULLHD", "H264", "H265", "1080P", "720P", "PART", "DISC", "10BIT"
        };

        public static string NormalizeCode(string code)
        {
            var raw = (code ?? string.Empty).Trim();
            if (raw.Length == 0)
            {
                return string.Empty;
            }

            var normalized = Regex.Replace(raw, @"\s+", "-")
                .ToUpperInvariant();
            normalized = Regex.Replace(normalized, @"^FC2[-_]?PPV[-_]?", "FC2-", RegexOptions.IgnoreCase);

            var uncensoredNumeric = Regex.Match(normalized, @"(\d{6})[-_](\d{2,3})");
            if (uncensoredNumeric.Success)
            {
                var separator = uncensoredNumeric.Value.Contains("_") ? "_" : "-";
                return $"{uncensoredNumeric.Groups[1].Value}{separator}{uncensoredNumeric.Groups[2].Value}";
            }

            var compact = Regex.Match(normalized, @"^([A-Z]{2,10})(\d{3,6})$");
            if (compact.Success)
            {
                var number = Regex.Replace(compact.Groups[2].Value, @"^0+(?=\d{3})", string.Empty);
                return $"{compact.Groups[1].Value}-{number}";
            }

            var trimmed = Regex.Match(normalized, @"^([A-Z0-9]{2,15}[-_]\d{2,9})");
            return trimmed.Success ? trimmed.Groups[1].Value : normalized;
        }

        public static string ExtractCode(params string[] textParts)
        {
            var text = string.Join(" ", textParts ?? Array.Empty<string>());
            if (string.IsNullOrWhiteSpace(text))
            {
                return string.Empty;
            }

            var uncensoredHit = Regex.Match(text, @"(?:(PACOPACOMAMA|PACO|10MUSUME|10MU|1PONDO|CARIBBEANCOM|CARIB|HEYZO)[-_\s]*)?(\d{6})([-_])(\d{2,3})", RegexOptions.IgnoreCase);
            if (uncensoredHit.Success)
            {
                return NormalizeCode($"{uncensoredHit.Groups[2].Value}{uncensoredHit.Groups[3].Value}{uncensoredHit.Groups[4].Value}");
            }

            var mgstageFull = Regex.Match(text, @"\b(\d{3}[A-Z]{2,10})[-_\s](\d{2,6})\b", RegexOptions.IgnoreCase);
            if (mgstageFull.Success)
            {
                return NormalizeCode($"{mgstageFull.Groups[1].Value}-{mgstageFull.Groups[2].Value}");
            }

            var patterns = new[]
            {
                new CodePattern(@"([A-Z]{2,15})[-_\s]([A-Z]{1,2}\d{2,10})", "alphanum"),
                new CodePattern(@"FC2[-\s_]?(?:PPV)?[-\s_]?(\d{6,9})", "fc2"),
                new CodePattern(@"([A-Z]{2,15})[-_\s](\d{2,10})(?:[-_](\d{1,3}))?", "standard"),
                new CodePattern(@"(\d{6})([-_\s]?)(\d{2,3})", "numeric"),
                new CodePattern(@"\b([A-Z]{2,10})(\d{3,6})\b", "compactStandard"),
                new CodePattern(@"([A-Z]{1,2})(\d{3,4})", "compact")
            };

            foreach (var pattern in patterns)
            {
                var match = Regex.Match(text, pattern.Regex, RegexOptions.IgnoreCase);
                if (!match.Success)
                {
                    continue;
                }

                if (pattern.Type == "alphanum")
                {
                    return NormalizeCode(match.Value.Trim());
                }

                if (pattern.Type == "standard")
                {
                    var prefix = match.Groups[1].Value.ToUpperInvariant();
                    if (IsIgnored(prefix))
                    {
                        continue;
                    }

                    return NormalizeCode(match.Groups[3].Success
                        ? $"{prefix}-{match.Groups[2].Value}-{match.Groups[3].Value}"
                        : $"{prefix}-{match.Groups[2].Value}");
                }

                if (pattern.Type == "fc2")
                {
                    return NormalizeCode($"FC2-PPV-{match.Groups[1].Value}");
                }

                if (pattern.Type == "numeric")
                {
                    return NormalizeCode(match.Groups[2].Value == "_"
                        ? $"{match.Groups[1].Value}_{match.Groups[3].Value}"
                        : $"{match.Groups[1].Value}-{match.Groups[3].Value}");
                }

                if (pattern.Type == "compactStandard")
                {
                    var prefix = match.Groups[1].Value.ToUpperInvariant();
                    if (IsIgnored(prefix))
                    {
                        continue;
                    }

                    var number = Regex.Replace(match.Groups[2].Value, @"^0+(?=\d{3})", string.Empty);
                    return NormalizeCode($"{prefix}-{number}");
                }

                if (pattern.Type == "compact")
                {
                    return NormalizeCode(match.Value.ToUpperInvariant());
                }
            }

            return string.Empty;
        }

        private static bool IsIgnored(string prefix)
        {
            foreach (var item in IgnorePrefixes)
            {
                if (string.Equals(prefix, item, StringComparison.OrdinalIgnoreCase))
                {
                    return true;
                }
            }

            return false;
        }

        private sealed class CodePattern
        {
            public CodePattern(string regex, string type)
            {
                Regex = regex;
                Type = type;
            }

            public string Regex { get; }

            public string Type { get; }
        }
    }
}
