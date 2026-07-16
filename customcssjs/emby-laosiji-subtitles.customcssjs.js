// Laosiji Subtitles for Emby CustomCssJS Provider
// Requires the Emby.LaosijiSubtitles server plugin.
(function () {
    'use strict';

    const ROOT_ID = 'ls-subtitle-root';
    const STYLE_ID = 'ls-subtitle-style';
    const BUTTON_CLASS = 'ls-subtitle-entry';
    const API_ROOT = '/LaosijiSubtitles';

    const LANGUAGES = [
        { code: 'chs', label: '简体 chs' },
        { code: 'cht', label: '繁体 cht' },
        { code: 'chi', label: '中文 chi' },
        { code: 'eng', label: '英文 eng' },
        { code: 'jpn', label: '日文 jpn' }
    ];

    const state = {
        itemId: '',
        itemInfo: null,
        query: '',
        items: [],
        localItems: [],
        selectedItem: null,
        busy: false
    };

    function isEmbyWeb() {
        return /\/web\//i.test(location.pathname) || /\/web\/index\.html/i.test(location.href);
    }

    function getCurrentItemId() {
        const hash = location.hash || '';
        const candidates = [];
        const hashQuery = hash.includes('?') ? hash.slice(hash.indexOf('?') + 1) : '';
        if (hashQuery) candidates.push(new URLSearchParams(hashQuery).get('id'));
        candidates.push(new URLSearchParams(location.search).get('id'));
        const hashMatch = hash.match(/[?&]id=([^&]+)/i) || hash.match(/item\?id=([^&]+)/i);
        if (hashMatch) candidates.push(decodeURIComponent(hashMatch[1]));
        return candidates.find(Boolean) || '';
    }

    function isVisible(el) {
        if (!el || el.closest('[hidden], .hide, [aria-hidden="true"]')) return false;
        const style = window.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden') return false;
        return !!el.getClientRects().length;
    }

    function resolveTitleElem() {
        const nodes = Array.from(document.querySelectorAll(
            'h1, h2, h3.itemName, .itemName-primary, .pageTitle, .nameContainer h3, [class*="itemName"]'
        ));
        for (const el of nodes) {
            const text = (el.textContent || '').trim();
            if (text && isVisible(el)) return el;
        }
        return null;
    }

    function resolveTrackSelectionsAnchor() {
        const candidates = Array.from(document.querySelectorAll(
            'form.trackSelections, form.detail-lineItem, .trackSelections'
        ));
        for (const el of candidates) {
            if (!isVisible(el)) continue;
            if (el.querySelector?.('.selectSubtitlesContainer, .selectSubtitles, .detailTrackSelect')) {
                return el;
            }
        }
        return null;
    }

    function resolveMoreCommandsButton(container) {
        if (!container) return null;
        const buttons = Array.from(container.querySelectorAll('.btnMoreCommands, button'));
        return buttons.find(el => el.classList?.contains('btnMoreCommands') && isVisible(el))
            || buttons.find(el => isVisible(el)
                && ((el.getAttribute('title') || '') === '\u66f4\u591a'
                    || (el.getAttribute('aria-label') || '') === '\u66f4\u591a'));
    }

    function resolveMainDetailButtons() {
        const candidates = Array.from(document.querySelectorAll(
            '.mainDetailButtons.detailButtons, .detailButtons.mainDetailButtons'
        ));
        for (const el of candidates) {
            if (!isVisible(el)) continue;
            if (resolveMoreCommandsButton(el)) return el;
        }
        return null;
    }

    function getInsertAnchor(titleElem) {
        return resolveTrackSelectionsAnchor()
            || titleElem?.closest('.itemPrimaryNameContainer, .nameContainer, .detailPageWrapperContainer .infoWrapper')
            || titleElem;
    }

    function normalizeCode(code) {
        const raw = String(code || '').trim();
        if (!raw) return '';
        const normalized = raw
            .replace(/\s+/g, '-')
            .replace(/^FC2[-_]?PPV[-_]?/i, 'FC2-')
            .toUpperCase();
        const uncensoredNumeric = normalized.match(/(\d{6})[-_](\d{2,3})/);
        if (uncensoredNumeric) {
            const sep = uncensoredNumeric[0].includes('_') ? '_' : '-';
            return `${uncensoredNumeric[1]}${sep}${uncensoredNumeric[2]}`;
        }
        const compact = normalized.match(/^([A-Z]{2,10})(\d{3,6})$/);
        if (compact) {
            const number = compact[2].replace(/^0+(?=\d{3})/, '');
            return `${compact[1]}-${number}`;
        }
        const trimmed = normalized.match(/^([A-Z0-9]{2,15}[-_]\d{2,9})/);
        return trimmed ? trimmed[1] : normalized;
    }

    function extractCode(text) {
        if (!text) return '';
        const source = String(text);
        const uncensoredHit = source.match(/(?:(PACOPACOMAMA|PACO|10MUSUME|10MU|1PONDO|CARIBBEANCOM|CARIB|HEYZO)[-_\s]*)?(\d{6})([-_])(\d{2,3})/i);
        if (uncensoredHit) return normalizeCode(`${uncensoredHit[2]}${uncensoredHit[3]}${uncensoredHit[4]}`);
        const mgstageFull = source.match(/\b(\d{3}[A-Z]{2,10})[-_\s](\d{2,6})\b/i);
        if (mgstageFull) return normalizeCode(`${mgstageFull[1]}-${mgstageFull[2]}`);

        const ignore = new Set(['FULLHD', 'H264', 'H265', '1080P', '720P', 'PART', 'DISC', '10BIT']);
        const patterns = [
            { regex: /([A-Z]{2,15})[-_\s]([A-Z]{1,2}\d{2,10})/i, type: 'alphanum' },
            { regex: /FC2[-\s_]?(?:PPV)?[-\s_]?(\d{6,9})/i, type: 'fc2' },
            { regex: /([A-Z]{2,15})[-_\s](\d{2,10})(?:[-_](\d{1,3}))?/i, type: 'standard' },
            { regex: /(\d{6})([-_\s]?)(\d{2,3})/, type: 'numeric' },
            { regex: /\b([A-Z]{2,10})(\d{3,6})\b/i, type: 'compactStandard' },
            { regex: /([A-Z]{1,2})(\d{3,4})/i, type: 'compact' }
        ];

        for (const { regex, type } of patterns) {
            const match = source.match(regex);
            if (!match) continue;
            if (type === 'alphanum') return normalizeCode(match[0].trim());
            if (type === 'fc2') return normalizeCode(`FC2-PPV-${match[1]}`);
            if (type === 'standard') {
                const prefix = match[1].toUpperCase();
                if (ignore.has(prefix)) continue;
                return normalizeCode(match[3] ? `${prefix}-${match[2]}-${match[3]}` : `${prefix}-${match[2]}`);
            }
            if (type === 'numeric') {
                return normalizeCode(match[2] === '_' ? `${match[1]}_${match[3]}` : `${match[1]}-${match[3]}`);
            }
            if (type === 'compactStandard') {
                const prefix = match[1].toUpperCase();
                if (ignore.has(prefix)) continue;
                return normalizeCode(`${prefix}-${match[2].replace(/^0+(?=\d{3})/, '')}`);
            }
            if (type === 'compact') return normalizeCode(match[0].toUpperCase());
        }
        return '';
    }

    function injectStyle() {
        if (document.getElementById(STYLE_ID)) return;
        const style = document.createElement('style');
        style.id = STYLE_ID;
        style.textContent = `
.ls-subtitle-button-row{width:100%;display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:8px}
.btnLaosijiSubtitles .detailButton-autotext-icon{color:#38bdf8!important;text-shadow:0 0 10px rgba(56,189,248,.35)}
.btnLaosijiSubtitles:hover .detailButton-autotext-icon{color:#0ea5e9!important;text-shadow:0 0 12px rgba(14,165,233,.45)}
.ls-modal{position:fixed;inset:0;z-index:2147483600;display:flex;align-items:center;justify-content:center;padding:18px;background:rgba(15,23,42,.58);backdrop-filter:blur(5px);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif;box-sizing:border-box}
.ls-modal *{box-sizing:border-box}
.ls-panel{width:min(980px,94vw);height:min(760px,88vh);max-height:88vh;display:flex;flex-direction:column;overflow:hidden;border:1px solid rgba(203,213,225,.9);border-radius:8px;background:#fff;color:#111827;box-shadow:0 24px 70px rgba(15,23,42,.38)}
.ls-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:13px 15px;border-bottom:1px solid #e5e7eb;background:#f8fafc}
.ls-title-wrap{min-width:0;display:flex;flex-direction:column;gap:3px}
.ls-title{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:15px;font-weight:850}
.ls-subtitle{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#64748b;font-size:12px}
.ls-close{width:30px;height:30px;border:0;border-radius:7px;background:#e2e8f0;color:#334155;font-size:22px;line-height:1;cursor:pointer}
.ls-close:hover{background:#cbd5e1}
.ls-toolbar{display:grid;grid-template-columns:minmax(160px,1fr) 124px auto auto auto auto;gap:9px;padding:12px;border-bottom:1px solid #e5e7eb;background:#fff}
.ls-input,.ls-select{width:100%;height:34px;min-width:0;padding:0 10px;border:1px solid #cbd5e1;border-radius:7px;background:#fff;color:#111827;font-size:13px;outline:none}
.ls-input:focus,.ls-select:focus{border-color:#0f766e;box-shadow:0 0 0 3px rgba(20,184,166,.15)}
.ls-action{height:34px;padding:0 13px;border:0;border-radius:7px;background:#0f766e;color:#fff;font-size:13px;font-weight:800;cursor:pointer;white-space:nowrap}
.ls-action.secondary{background:#2563eb}
.ls-action:disabled{opacity:.6;cursor:wait}
.ls-body{flex:1 1 auto;min-height:0;display:grid;grid-template-columns:minmax(0,1fr) minmax(280px,42%);overflow:hidden}
.ls-results{min-width:0;min-height:0;overflow-y:auto;overscroll-behavior:contain;touch-action:pan-y;-webkit-overflow-scrolling:touch;padding:12px;border-right:1px solid #e5e7eb;background:#f8fafc}
.ls-status{padding:40px 12px;color:#64748b;font-size:14px;text-align:center}
.ls-row{display:grid;grid-template-columns:minmax(0,1fr) 58px 132px;gap:9px;align-items:center;margin-bottom:8px;padding:10px;border:1px solid #e5e7eb;border-radius:8px;background:#fff}
.ls-row-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#0f172a;font-size:13px;font-weight:750}
.ls-row-meta{margin-top:3px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#64748b;font-size:11px}
.ls-ext{justify-self:start;padding:3px 8px;border-radius:999px;background:#e0f2fe;color:#075985;font-size:12px;font-weight:800;text-transform:uppercase}
.ls-row-actions{display:flex;justify-content:flex-end;gap:7px}
.ls-small{height:28px;padding:0 9px;border:0;border-radius:7px;background:#0f766e;color:#fff;font-size:12px;font-weight:800;cursor:pointer}
.ls-small.download{background:#2563eb}
.ls-small:disabled{opacity:.62;cursor:wait}
.ls-preview{min-width:0;min-height:0;display:flex;flex-direction:column;overflow:hidden;background:#111827;color:#e5e7eb}
.ls-preview-head{display:flex;align-items:center;justify-content:space-between;gap:10px;min-height:42px;padding:10px 12px;border-bottom:1px solid rgba(255,255,255,.1);background:#0b1220}
.ls-preview-title{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;font-weight:800}
.ls-pre{flex:1 1 auto;min-height:0;margin:0;overflow-y:auto;overscroll-behavior:contain;touch-action:pan-y;-webkit-overflow-scrolling:touch;padding:13px 14px;font:12px/1.55 Consolas,Monaco,"Courier New",monospace;white-space:pre-wrap;word-break:break-word}
.ls-preview-empty{margin:auto;color:#94a3b8;font-size:13px}
.ls-foot{min-height:38px;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:8px 12px;border-top:1px solid #e5e7eb;background:#f8fafc;color:#475569;font-size:12px}
.ls-delete-option{display:inline-flex;align-items:center;gap:6px;white-space:nowrap;color:#334155;font-size:12px;font-weight:700}
.ls-delete-option input{width:14px;height:14px;margin:0;accent-color:#0f766e}
.ls-toast{position:fixed;left:50%;top:72px;z-index:2147483640;width:min(420px,calc(100vw - 32px));padding:12px 14px;border-radius:8px;background:#0f172a;color:#f8fafc;box-shadow:0 18px 44px rgba(0,0,0,.32);transform:translate(-50%,-10px);opacity:0;transition:opacity .18s ease,transform .18s ease;font:13px/1.45 Arial,"Microsoft YaHei",sans-serif}
.ls-toast.show{opacity:1;transform:translate(-50%,0)}
@media (max-width:760px){.ls-panel{height:min(820px,94vh);max-height:94vh}.ls-toolbar{grid-template-columns:1fr 1fr}.ls-body{grid-template-columns:1fr;grid-template-rows:minmax(0,1fr) minmax(0,1fr)}.ls-results{border-right:0;border-bottom:1px solid #e5e7eb;max-height:none}.ls-preview{min-height:0}.ls-row{grid-template-columns:1fr}.ls-row-actions{justify-content:flex-start}}
`;
        (document.head || document.documentElement).appendChild(style);
    }

    function showToast(text) {
        document.querySelector('.ls-toast')?.remove();
        const el = document.createElement('div');
        el.className = 'ls-toast';
        el.textContent = text;
        document.body.appendChild(el);
        requestAnimationFrame(() => el.classList.add('show'));
        setTimeout(() => {
            el.classList.remove('show');
            setTimeout(() => el.remove(), 220);
        }, 2600);
    }

    function readAccessTokenFromObject(value, depth) {
        if (!value || depth > 4) return '';
        if (typeof value === 'string') return '';
        if (typeof value.AccessToken === 'string') return value.AccessToken;
        if (typeof value.accessToken === 'string') return value.accessToken;
        if (typeof value.Token === 'string') return value.Token;
        for (const key of Object.keys(value)) {
            const found = readAccessTokenFromObject(value[key], depth + 1);
            if (found) return found;
        }
        return '';
    }

    function scanStorageForToken(storage) {
        if (!storage) return '';
        for (let i = 0; i < storage.length; i += 1) {
            const key = storage.key(i);
            const value = storage.getItem(key);
            if (!value || !/token|access/i.test(`${key} ${value.slice(0, 200)}`)) continue;
            try {
                const parsed = JSON.parse(value);
                const found = readAccessTokenFromObject(parsed, 0);
                if (found) return found;
            } catch {
                if (/^[A-Za-z0-9._~+/=-]{20,}$/.test(value)) return value;
            }
        }
        return '';
    }

    function getAccessToken() {
        const client = window.ApiClient || window.Emby?.ApiClient || window.ConnectionManager?.currentApiClient;
        const candidates = [
            client?.accessToken,
            client?._accessToken,
            client?.serverInfo?.AccessToken,
            client?._serverInfo?.AccessToken,
            client?.credentials?.AccessToken
        ];
        for (const candidate of candidates) {
            if (typeof candidate === 'function') {
                try {
                    const value = candidate.call(client);
                    if (value) return value;
                } catch {
                }
            } else if (typeof candidate === 'string' && candidate) {
                return candidate;
            }
        }
        return scanStorageForToken(localStorage) || scanStorageForToken(sessionStorage);
    }

    function apiUrl(path, params) {
        const url = new URL(path, location.origin);
        if (params) {
            Object.entries(params).forEach(([key, value]) => {
                if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, value);
            });
        }
        return url.href;
    }

    async function apiFetch(path, options) {
        const token = getAccessToken();
        const headers = Object.assign({ Accept: 'application/json' }, options?.headers || {});
        if (token) headers['X-Emby-Token'] = token;
        const response = await fetch(apiUrl(path, options?.params), Object.assign({}, options, { headers }));
        const text = await response.text();
        let json = {};
        try {
            json = text ? JSON.parse(text) : {};
        } catch {
            json = { Success: false, Error: text || `HTTP ${response.status}` };
        }
        if (!response.ok) {
            throw new Error(json.Error || json.error || `HTTP ${response.status}`);
        }
        const success = json.Success ?? json.success;
        if (success === false) {
            throw new Error(json.Error || json.error || '请求失败');
        }
        return json;
    }

    function jsonPost(path, body) {
        return apiFetch(path, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body || {})
        });
    }

    function readList(json) {
        return json.Items || json.items || [];
    }

    function readText(json) {
        return json.Text ?? json.text ?? '';
    }

    function readField(json, pascal, camel) {
        return json[pascal] ?? json[camel] ?? '';
    }

    function setBusy(value) {
        state.busy = value;
        document.querySelectorAll('.ls-action,.ls-small').forEach(btn => {
            btn.disabled = value && btn.dataset.keepEnabled !== '1';
        });
    }

    function setStatus(text) {
        const foot = document.querySelector('.ls-foot-status');
        if (foot) foot.textContent = text || '';
    }

    function setSourceLabel(text) {
        const label = document.querySelector('.ls-source-label');
        if (label) label.textContent = text || '';
    }

    function formatBytes(value) {
        const bytes = Number(value || 0);
        if (!bytes) return '';
        if (bytes < 1024) return `${bytes} B`;
        if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
        return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
    }

    function formatDate(value) {
        if (!value) return '';
        const date = new Date(value);
        if (Number.isNaN(date.getTime())) return '';
        return date.toLocaleString();
    }

    function renderResults(message) {
        const container = document.querySelector('.ls-results');
        if (!container) return;
        container.innerHTML = '';
        if (message) {
            const status = document.createElement('div');
            status.className = 'ls-status';
            status.textContent = message;
            container.appendChild(status);
            return;
        }
        if (!state.items.length) {
            const status = document.createElement('div');
            status.className = 'ls-status';
            status.textContent = '未找到字幕';
            container.appendChild(status);
            return;
        }
        state.items.forEach(item => {
            const row = document.createElement('div');
            row.className = 'ls-row';

            const text = document.createElement('div');
            const name = document.createElement('div');
            const meta = document.createElement('div');
            name.className = 'ls-row-name';
            name.textContent = item.Name || item.name || '未命名字幕';
            name.title = name.textContent;
            meta.className = 'ls-row-meta';
            const score = item.Score ?? item.score;
            meta.textContent = [item.Languages || item.languages, score ? `score ${score}` : '']
                .filter(Boolean)
                .join(' · ') || '迅雷字幕';
            text.append(name, meta);

            const ext = document.createElement('span');
            ext.className = 'ls-ext';
            ext.textContent = item.Ext || item.ext || 'file';

            const actions = document.createElement('div');
            actions.className = 'ls-row-actions';

            const preview = document.createElement('button');
            preview.type = 'button';
            preview.className = 'ls-small';
            preview.textContent = '预览';
            preview.addEventListener('click', () => previewItem(item));

            const download = document.createElement('button');
            download.type = 'button';
            download.className = 'ls-small download';
            download.textContent = '下载';
            download.addEventListener('click', () => downloadItem(item));

            actions.append(preview, download);
            row.append(text, ext, actions);
            container.appendChild(row);
        });
    }

    function renderLocalResults(message) {
        const container = document.querySelector('.ls-results');
        if (!container) return;
        container.innerHTML = '';
        if (message) {
            const status = document.createElement('div');
            status.className = 'ls-status';
            status.textContent = message;
            container.appendChild(status);
            return;
        }
        if (!state.localItems.length) {
            const status = document.createElement('div');
            status.className = 'ls-status';
            status.textContent = '未找到本地字幕';
            container.appendChild(status);
            return;
        }
        state.localItems.forEach(item => {
            const row = document.createElement('div');
            row.className = 'ls-row';

            const text = document.createElement('div');
            const name = document.createElement('div');
            const meta = document.createElement('div');
            name.className = 'ls-row-name';
            name.textContent = item.FileName || item.fileName || '本地字幕';
            name.title = name.textContent;
            meta.className = 'ls-row-meta';
            const language = item.LanguageCode || item.languageCode;
            const size = formatBytes(item.SizeBytes ?? item.sizeBytes);
            const modified = formatDate(item.LastWriteTimeUtc ?? item.lastWriteTimeUtc);
            meta.textContent = [language, size, modified].filter(Boolean).join(' · ') || '本地字幕';
            text.append(name, meta);

            const ext = document.createElement('span');
            ext.className = 'ls-ext';
            ext.textContent = item.Ext || item.ext || 'file';

            const actions = document.createElement('div');
            actions.className = 'ls-row-actions';

            const preview = document.createElement('button');
            preview.type = 'button';
            preview.className = 'ls-small';
            preview.textContent = '预览';
            preview.addEventListener('click', () => previewLocalItem(item));

            actions.append(preview);
            row.append(text, ext, actions);
            container.appendChild(row);
        });
    }

    function renderPreview(title, text) {
        const preview = document.querySelector('.ls-preview');
        if (!preview) return;
        preview.innerHTML = '';
        const head = document.createElement('div');
        head.className = 'ls-preview-head';
        const label = document.createElement('div');
        label.className = 'ls-preview-title';
        label.textContent = title || '预览';
        head.appendChild(label);
        const pre = document.createElement('pre');
        pre.className = 'ls-pre';
        const lines = String(text || '').split(/\r?\n/);
        pre.textContent = lines.map((line, index) => `${String(index + 1).padStart(String(lines.length).length, ' ')}. ${line}`).join('\n');
        preview.append(head, pre);
    }

    function renderPreviewEmpty(text) {
        const preview = document.querySelector('.ls-preview');
        if (!preview) return;
        preview.innerHTML = '';
        const empty = document.createElement('div');
        empty.className = 'ls-preview-empty';
        empty.textContent = text || '选择字幕后预览';
        preview.appendChild(empty);
    }

    async function loadItemInfo() {
        const titleText = resolveTitleElem()?.textContent || document.title || '';
        const localCode = extractCode(titleText);
        const json = await apiFetch(`${API_ROOT}/ItemInfo`, { params: { ItemId: state.itemId } });
        state.itemInfo = json;
        const detected = readField(json, 'DetectedCode', 'detectedCode') || localCode;
        const fileName = readField(json, 'FileName', 'fileName');
        const name = readField(json, 'Name', 'name') || titleText.trim();
        const subtitle = document.querySelector('.ls-subtitle');
        if (subtitle) subtitle.textContent = [name, fileName].filter(Boolean).join(' · ');
        const input = document.querySelector('.ls-input');
        if (input && !input.value) input.value = detected || localCode || '';
        state.query = input?.value || '';
        return state.query;
    }

    async function searchSubtitles() {
        const input = document.querySelector('.ls-input');
        const query = normalizeCode(input?.value || state.query || '');
        if (!query) {
            renderResults('请输入番号');
            return;
        }
        if (input) input.value = query;
        state.query = query;
        state.selectedItem = null;
        setSourceLabel('来源：迅雷字幕');
        setBusy(true);
        setStatus('正在搜索...');
        renderResults('正在搜索字幕...');
        renderPreviewEmpty('选择字幕后预览');
        try {
            const json = await jsonPost(`${API_ROOT}/Search`, { ItemId: state.itemId, Query: query });
            state.items = readList(json);
            renderResults();
            const parsed = json.ParsedItemCount ?? json.parsedItemCount;
            const http = json.HttpStatusCode ?? json.httpStatusCode;
            setStatus(`搜索词 ${json.Query || json.query || query} · HTTP ${http || '-'} · 解析 ${parsed ?? '-'} 条 · 展示 ${state.items.length} 条`);
        } catch (err) {
            state.items = [];
            renderResults(err.message || '字幕搜索失败');
            setStatus('搜索失败');
        } finally {
            setBusy(false);
        }
    }

    async function loadLocalSubtitles() {
        state.selectedItem = null;
        setSourceLabel('来源：本地字幕');
        setBusy(true);
        setStatus('正在读取本地字幕...');
        renderLocalResults('正在读取本地字幕...');
        renderPreviewEmpty('选择本地字幕后预览');
        try {
            const json = await apiFetch(`${API_ROOT}/Local`, { params: { ItemId: state.itemId } });
            state.localItems = readList(json);
            renderLocalResults();
            const stem = json.FileStem ?? json.fileStem ?? '';
            setStatus(`本地字幕 ${state.localItems.length} 条${stem ? ` · ${stem}` : ''}`);
        } catch (err) {
            state.localItems = [];
            renderLocalResults(err.message || '本地字幕读取失败');
            setStatus('本地字幕读取失败');
        } finally {
            setBusy(false);
        }
    }

    async function debugSearch() {
        const input = document.querySelector('.ls-input');
        const query = normalizeCode(input?.value || state.query || '');
        if (!query) {
            renderResults('请输入番号');
            return;
        }
        if (input) input.value = query;
        state.selectedItem = null;
        setSourceLabel('来源：诊断');
        setBusy(true);
        setStatus('正在诊断搜索...');
        renderPreviewEmpty('正在诊断搜索...');
        try {
            const json = await jsonPost(`${API_ROOT}/DebugSearch`, { ItemId: state.itemId, Query: query });
            const items = readList(json);
            const report = [
                `InputQuery: ${json.InputQuery ?? json.inputQuery ?? ''}`,
                `Query: ${json.Query ?? json.query ?? ''}`,
                `RequestUrl: ${json.RequestUrl ?? json.requestUrl ?? ''}`,
                `HttpStatusCode: ${json.HttpStatusCode ?? json.httpStatusCode ?? ''}`,
                `RawBodyLength: ${json.RawBodyLength ?? json.rawBodyLength ?? ''}`,
                `ParsedItemCount: ${json.ParsedItemCount ?? json.parsedItemCount ?? ''}`,
                `ResultItems: ${items.length}`,
                '',
                'FirstItems:',
                JSON.stringify(items.slice(0, 5), null, 2),
                '',
                'RawBodyPreview:',
                json.RawBodyPreview ?? json.rawBodyPreview ?? ''
            ].join('\n');
            renderPreview('诊断结果', report);
            setStatus(`诊断完成 · 解析 ${json.ParsedItemCount ?? json.parsedItemCount ?? '-'} 条 · 展示 ${items.length} 条`);
        } catch (err) {
            renderPreview('诊断失败', err.stack || err.message || String(err));
            setStatus('诊断失败');
        } finally {
            setBusy(false);
        }
    }

    async function previewItem(item) {
        state.selectedItem = item;
        setBusy(true);
        setStatus('正在读取预览...');
        renderPreviewEmpty('正在读取预览...');
        try {
            const json = await jsonPost(`${API_ROOT}/Preview`, {
                Url: item.Url || item.url,
                Name: item.Name || item.name,
                Ext: item.Ext || item.ext
            });
            const previewable = json.Previewable ?? json.previewable;
            if (previewable === false) {
                renderPreviewEmpty('该格式暂不支持预览，可以直接下载');
            } else {
                renderPreview(item.Name || item.name, readText(json));
            }
            setStatus('预览完成');
        } catch (err) {
            renderPreviewEmpty(err.message || '预览失败');
            setStatus('预览失败');
        } finally {
            setBusy(false);
        }
    }

    async function previewLocalItem(item) {
        state.selectedItem = null;
        const fileName = item.FileName || item.fileName;
        setBusy(true);
        setStatus('正在读取本地预览...');
        renderPreviewEmpty('正在读取本地预览...');
        try {
            const json = await jsonPost(`${API_ROOT}/LocalPreview`, {
                ItemId: state.itemId,
                FileName: fileName
            });
            const previewable = json.Previewable ?? json.previewable;
            if (previewable === false) {
                renderPreviewEmpty('该本地字幕格式暂不支持预览');
            } else {
                renderPreview(`本地：${fileName}`, readText(json));
            }
            setStatus('本地预览完成');
        } catch (err) {
            renderPreviewEmpty(err.message || '本地预览失败');
            setStatus('本地预览失败');
        } finally {
            setBusy(false);
        }
    }

    async function refreshItem() {
        const token = getAccessToken();
        const headers = {};
        if (token) headers['X-Emby-Token'] = token;
        const params = new URLSearchParams({
            Recursive: 'false',
            ImageRefreshMode: 'Default',
            MetadataRefreshMode: 'Default',
            ReplaceAllImages: 'false',
            ReplaceAllMetadata: 'false'
        });
        await fetch(apiUrl(`/Items/${encodeURIComponent(state.itemId)}/Refresh?${params.toString()}`), {
            method: 'POST',
            headers
        });
    }

    async function downloadItem(item) {
        const lang = document.querySelector('.ls-select')?.value || 'chs';
        const deleteExisting = document.querySelector('.ls-delete-existing')?.checked !== false;
        setBusy(true);
        setStatus('Downloading and saving...');
        try {
            const json = await jsonPost(`${API_ROOT}/Download`, {
                ItemId: state.itemId,
                Url: item.Url || item.url,
                Name: item.Name || item.name,
                Ext: item.Ext || item.ext,
                LanguageCode: lang,
                DeleteExisting: deleteExisting
            });
            try {
                await refreshItem();
            } catch {
            }
            const fileName = readField(json, 'FileName', 'fileName');
            const deletedCount = json.DeletedSubtitleCount ?? json.deletedSubtitleCount ?? 0;
            const suffix = deletedCount ? `; deleted ${deletedCount} old subtitle(s)` : '';
            setStatus(`Saved: ${fileName}${suffix}. Refreshing page...`);
            showToast(`Saved subtitle: ${fileName}${suffix}`);
            window.setTimeout(() => window.location.reload(), 900);
        } catch (err) {
            setStatus(err.message || 'Download failed');
            showToast(err.message || 'Download failed');
        } finally {
            setBusy(false);
        }
    }

    function enableInnerScroll(root) {
        root.querySelectorAll('.ls-results, .ls-preview, .ls-pre').forEach(el => {
            el.addEventListener('wheel', event => event.stopPropagation(), { passive: true });
            el.addEventListener('touchmove', event => event.stopPropagation(), { passive: true });
        });
    }

    function closeModal() {
        document.getElementById(ROOT_ID)?.remove();
        document.removeEventListener('keydown', onKeydown, true);
    }

    function onKeydown(event) {
        if (event.key === 'Escape') closeModal();
    }

    function openModal() {
        injectStyle();
        closeModal();
        state.itemId = getCurrentItemId();
        state.itemInfo = null;
        state.items = [];
        state.localItems = [];
        state.selectedItem = null;

        const root = document.createElement('div');
        root.id = ROOT_ID;
        root.className = 'ls-modal';
        root.innerHTML = `
<section class="ls-panel" role="dialog" aria-modal="true">
  <div class="ls-head">
    <div class="ls-title-wrap">
      <div class="ls-title">字幕下载</div>
      <div class="ls-subtitle">正在读取媒体信息...</div>
    </div>
    <button class="ls-close" type="button" title="关闭">×</button>
  </div>
  <div class="ls-toolbar">
    <input class="ls-input" type="text" placeholder="番号">
    <select class="ls-select"></select>
    <button class="ls-action secondary ls-search" type="button">搜索</button>
    <button class="ls-action secondary ls-local-subtitles" type="button">本地</button>
    <button class="ls-action secondary ls-debug-search" type="button">诊断</button>
    <button class="ls-action ls-download-selected" type="button">下载选中</button>
  </div>
  <div class="ls-body">
    <div class="ls-results"><div class="ls-status">正在读取媒体信息...</div></div>
    <div class="ls-preview"><div class="ls-preview-empty">选择字幕后预览</div></div>
  </div>
  <div class="ls-foot">
    <label class="ls-delete-option"><input class="ls-delete-existing" type="checkbox" checked>下载前删除旧字幕</label>
    <span class="ls-foot-status">准备中</span>
    <span class="ls-source-label">来源：迅雷字幕</span>
  </div>
</section>`;
        document.body.appendChild(root);
        document.addEventListener('keydown', onKeydown, true);
        enableInnerScroll(root);

        root.addEventListener('click', event => {
            if (event.target === root) closeModal();
        });
        root.querySelector('.ls-close')?.addEventListener('click', closeModal);
        root.querySelector('.ls-search')?.addEventListener('click', searchSubtitles);
        root.querySelector('.ls-local-subtitles')?.addEventListener('click', loadLocalSubtitles);
        root.querySelector('.ls-debug-search')?.addEventListener('click', debugSearch);
        root.querySelector('.ls-input')?.addEventListener('keydown', event => {
            if (event.key === 'Enter') searchSubtitles();
        });
        root.querySelector('.ls-download-selected')?.addEventListener('click', () => {
            if (state.selectedItem) downloadItem(state.selectedItem);
            else showToast('请先预览或选择一条字幕');
        });

        const select = root.querySelector('.ls-select');
        LANGUAGES.forEach(lang => {
            const option = document.createElement('option');
            option.value = lang.code;
            option.textContent = lang.label;
            select.appendChild(option);
        });

        loadItemInfo()
            .then(query => {
                if (query) return searchSubtitles();
                renderResults('请输入番号');
                setStatus('未识别到番号');
                return null;
            })
            .catch(err => {
                const titleText = resolveTitleElem()?.textContent || document.title || '';
                const code = extractCode(titleText);
                const input = root.querySelector('.ls-input');
                if (input) input.value = code;
                renderResults(err.message || '媒体信息读取失败');
                setStatus('媒体信息读取失败');
                if (code) searchSubtitles();
            });
    }

    function createButton(itemId) {
        let button;
        try {
            button = document.createElement('button', { is: 'emby-button' });
        } catch {
            button = document.createElement('button');
        }
        button.setAttribute('is', 'emby-button');
        button.type = 'button';
        button.className = `btnLaosijiSubtitles ${BUTTON_CLASS} fab detailButton detailButton-autotext emby-button emby-button-focusscale`;
        button.dataset.itemId = itemId;
        button.title = '\u641c\u7d22\u5e76\u4e0b\u8f7d\u5b57\u5e55';
        button.setAttribute('aria-label', button.title);
        button.innerHTML = '<i class="md-icon detailButton-autotext-icon fab-icon">\uE01C</i><div class="detailButton-autotext-text secondaryText">\u5b57\u5e55</div>';
        button.addEventListener('click', event => {
            event.preventDefault();
            event.stopPropagation();
            openModal();
        });
        return button;
    }

    function syncButton() {
        if (!isEmbyWeb()) return;
        const itemId = getCurrentItemId();
        if (!itemId) return;
        const titleElem = resolveTitleElem();
        injectStyle();

        const detailButtons = resolveMainDetailButtons();
        const moreButton = resolveMoreCommandsButton(detailButtons);
        const existingButtons = Array.from(document.querySelectorAll(`.${BUTTON_CLASS}`));
        if (detailButtons && moreButton) {
            let button = existingButtons.find(item => item.parentElement === detailButtons);
            existingButtons.filter(item => item !== button).forEach(item => item.remove());
            document.querySelectorAll('.ls-subtitle-button-row').forEach(item => item.remove());
            if (!button) {
                button = createButton(itemId);
            }
            if (button.previousElementSibling !== moreButton) {
                moreButton.insertAdjacentElement('afterend', button);
            }
            button.dataset.itemId = itemId;
            return;
        }

        const anchor = getInsertAnchor(titleElem);
        if (!anchor) return;
        const rows = Array.from(document.querySelectorAll('.ls-subtitle-button-row'));
        let row = rows.find(item => item.previousElementSibling === anchor);
        rows.filter(item => item !== row).forEach(item => item.remove());
        existingButtons.filter(item => !item.closest('.ls-subtitle-button-row')).forEach(item => item.remove());

        if (!row) {
            row = document.createElement('div');
            row.className = 'ls-subtitle-button-row';
            anchor.insertAdjacentElement('afterend', row);
        }
        row.dataset.itemId = itemId;
        row.innerHTML = '';
        row.appendChild(createButton(itemId));
    }

    function scheduleSync() {
        clearTimeout(scheduleSync.timer);
        scheduleSync.timer = setTimeout(syncButton, 180);
    }

    function patchHistory() {
        if (patchHistory.done) return;
        patchHistory.done = true;
        const wrap = name => {
            const original = history[name];
            history[name] = function () {
                const result = original.apply(this, arguments);
                setTimeout(scheduleSync, 0);
                return result;
            };
        };
        wrap('pushState');
        wrap('replaceState');
        window.addEventListener('popstate', scheduleSync);
        window.addEventListener('hashchange', scheduleSync);
    }

    function init() {
        patchHistory();
        const observer = new MutationObserver(scheduleSync);
        if (document.body) observer.observe(document.body, { childList: true, subtree: true });
        [0, 150, 350, 800, 1400, 2400, 4000].forEach(delay => setTimeout(syncButton, delay));
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init, { once: true });
    } else {
        init();
    }
})();
