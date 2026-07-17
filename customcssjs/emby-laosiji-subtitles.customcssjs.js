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
        selectedLocalItem: null,
        view: 'online',
        previewMode: 'closed',
        previewRequestId: 0,
        localLoaded: false,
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
.ls-modal{position:fixed;inset:0;z-index:2147483600;display:flex;align-items:center;justify-content:center;padding:18px;background:rgba(17,24,39,.62);backdrop-filter:blur(5px);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif;box-sizing:border-box}
.ls-modal *{box-sizing:border-box;letter-spacing:0}
.ls-panel{--ls-bg:#fff;--ls-subtle:#f6f8fa;--ls-border:#d8dee6;--ls-text:#172033;--ls-muted:#5f6f82;--ls-primary:#0f766e;--ls-primary-hover:#0b5f59;--ls-blue:#2563eb;--ls-preview:#171a20;--ls-preview-head:#20242c;width:min(1160px,96vw);height:min(780px,92vh);max-height:92vh;display:flex;flex-direction:column;overflow:hidden;border:1px solid rgba(216,222,230,.92);border-radius:8px;background:var(--ls-bg);color:var(--ls-text);box-shadow:0 24px 72px rgba(0,0,0,.4)}
.ls-head{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:14px 16px;border-bottom:1px solid var(--ls-border);background:var(--ls-subtle)}
.ls-title-wrap{min-width:0;display:flex;flex-direction:column;gap:4px}
.ls-title{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:16px;font-weight:750}
.ls-subtitle{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--ls-muted);font-size:12px}
.ls-close,.ls-preview-close{width:44px;height:44px;flex:0 0 44px;border:0;border-radius:6px;background:transparent;color:#526174;font-size:24px;line-height:1;cursor:pointer;touch-action:manipulation}
.ls-close:hover{background:#e7ebf0;color:#182235}.ls-preview-close{color:#cbd5e1}.ls-preview-close:hover{background:rgba(255,255,255,.1);color:#fff}
.ls-toolbar{display:grid;grid-template-columns:minmax(200px,1fr) 150px auto auto;align-items:end;gap:10px;padding:12px 16px;background:var(--ls-bg)}
.ls-field{min-width:0;display:flex;flex-direction:column;gap:5px}.ls-field-label{color:var(--ls-muted);font-size:11px;font-weight:650}
.ls-input,.ls-select,.ls-compare-select{width:100%;height:44px;min-width:0;padding:0 11px;border:1px solid #bfc9d6;border-radius:6px;background:#fff;color:var(--ls-text);font-size:14px;outline:none}
.ls-input:focus,.ls-select:focus,.ls-compare-select:focus{border-color:var(--ls-primary);box-shadow:0 0 0 3px rgba(15,118,110,.16)}
.ls-action{height:44px;padding:0 16px;border:1px solid transparent;border-radius:6px;background:var(--ls-primary);color:#fff;font-size:13px;font-weight:750;cursor:pointer;white-space:nowrap;touch-action:manipulation}
.ls-action:hover{background:var(--ls-primary-hover)}.ls-action.secondary{background:#fff;border-color:#bfc9d6;color:#334155}.ls-action.secondary:hover{background:#f2f5f8}.ls-action.danger{background:#b42318}.ls-action.danger:hover{background:#8f1d14}
.ls-action:disabled,.ls-small:disabled{opacity:.5;cursor:wait}
.ls-tabs{display:flex;align-items:flex-end;gap:20px;min-height:45px;padding:0 16px;border-bottom:1px solid var(--ls-border);background:var(--ls-bg)}
.ls-tab{position:relative;min-height:44px;padding:0 2px;border:0;background:transparent;color:var(--ls-muted);font-size:13px;font-weight:700;cursor:pointer;touch-action:manipulation}.ls-tab:hover{color:var(--ls-text)}.ls-tab[aria-selected="true"]{color:var(--ls-primary)}.ls-tab[aria-selected="true"]:after{content:"";position:absolute;left:0;right:0;bottom:-1px;height:3px;background:var(--ls-primary)}
.ls-count{display:inline-flex;align-items:center;justify-content:center;min-width:20px;height:20px;margin-left:5px;padding:0 6px;border-radius:10px;background:#e7ebf0;color:#536274;font-size:11px;font-variant-numeric:tabular-nums}.ls-tab[aria-selected="true"] .ls-count{background:#d7f0ec;color:#0b5f59}
.ls-body{flex:1 1 auto;min-height:0;display:grid;grid-template-columns:minmax(0,1fr);overflow:hidden;background:var(--ls-subtle)}
.ls-body.is-preview-open{grid-template-columns:minmax(320px,1fr) minmax(390px,46%)}.ls-body.is-compare-open{grid-template-columns:minmax(260px,32%) minmax(0,68%)}
.ls-results{min-width:0;min-height:0;overflow-y:auto;overscroll-behavior:contain;touch-action:pan-y;-webkit-overflow-scrolling:touch;padding:12px 16px;background:var(--ls-subtle)}
.ls-body:not(.is-preview-open):not(.is-compare-open) .ls-results{padding-right:max(16px,calc((100% - 920px)/2)) ;padding-left:max(16px,calc((100% - 920px)/2))}
.ls-body.is-preview-open .ls-results,.ls-body.is-compare-open .ls-results{border-right:1px solid var(--ls-border)}
.ls-body.is-compare-open .ls-row{grid-template-columns:minmax(0,1fr) auto}.ls-body.is-compare-open .ls-ext,.ls-body.is-compare-open .ls-small:not(.compare){display:none}.ls-body.is-compare-open .ls-row-actions{grid-column:auto}
.ls-status{display:flex;min-height:180px;align-items:center;justify-content:center;padding:32px 12px;color:var(--ls-muted);font-size:14px;text-align:center}
.ls-row{display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:12px;align-items:center;min-height:68px;margin-bottom:8px;padding:10px 12px;border:1px solid var(--ls-border);border-radius:7px;background:#fff;transition:border-color .16s ease,box-shadow .16s ease}.ls-row:hover{border-color:#b7c2cf}.ls-row.is-selected{border-color:var(--ls-primary);box-shadow:0 0 0 2px rgba(15,118,110,.12)}
.ls-row-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#172033;font-size:13px;font-weight:720}
.ls-row-meta{margin-top:4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--ls-muted);font-size:11px}
.ls-ext{justify-self:start;padding:4px 8px;border-radius:4px;background:#e0f2fe;color:#075985;font-size:11px;font-weight:800;text-transform:uppercase}
.ls-row-actions{display:flex;justify-content:flex-end;gap:8px}.ls-small{min-width:54px;height:44px;padding:0 10px;border:1px solid #bfc9d6;border-radius:6px;background:#fff;color:#334155;font-size:12px;font-weight:750;cursor:pointer;touch-action:manipulation}.ls-small:hover{background:#f2f5f8}.ls-small.compare{border-color:#8db8b3;color:#0b665f}.ls-small.download{border-color:var(--ls-blue);background:var(--ls-blue);color:#fff}.ls-small.download:hover{background:#1d4ed8}
.ls-preview{min-width:0;min-height:0;display:flex;flex-direction:column;overflow:hidden;background:var(--ls-preview);color:#e7ebf0}.ls-preview[hidden]{display:none}
.ls-preview-head{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:58px;padding:7px 8px 7px 14px;border-bottom:1px solid rgba(255,255,255,.1);background:var(--ls-preview-head)}
.ls-preview-title-wrap{min-width:0;display:flex;flex-direction:column;gap:3px}.ls-preview-eyebrow{color:#8fc7bf;font-size:10px;font-weight:750;text-transform:uppercase}.ls-preview-title{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#f8fafc;font-size:13px;font-weight:750}.ls-preview-head-actions{display:flex;align-items:center;gap:8px}.ls-preview-head .ls-action{height:44px;padding:0 12px}
.ls-preview-content{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;overflow:hidden}.ls-pre{flex:1 1 auto;min-height:0;margin:0;overflow:auto;overscroll-behavior:contain;touch-action:pan-y;-webkit-overflow-scrolling:touch;padding:16px;font:12px/1.62 Consolas,Monaco,"Courier New",monospace;white-space:pre-wrap;word-break:break-word;color:#e5e7eb}.ls-preview-empty{display:flex;flex:1 1 auto;align-items:center;justify-content:center;padding:24px;color:#9ca7b6;font-size:13px;text-align:center}
.ls-compare-tools{display:grid;grid-template-columns:minmax(180px,1fr) auto;gap:10px;align-items:end;padding:10px 12px;border-bottom:1px solid rgba(255,255,255,.1);background:#171a20}.ls-compare-tools .ls-field-label{color:#aeb8c5}.ls-compare-select{height:44px;border-color:#4b5563;background:#242933;color:#f1f5f9}.ls-compare-tools .ls-action{height:44px}
.ls-compare-grid{flex:1 1 auto;min-height:0;display:grid;grid-template-columns:1fr 1fr;overflow:hidden}.ls-compare-pane{min-width:0;min-height:0;display:flex;flex-direction:column;overflow:hidden}.ls-compare-pane+.ls-compare-pane{border-left:1px solid rgba(255,255,255,.12)}.ls-compare-label{display:flex;align-items:center;gap:8px;min-height:42px;padding:8px 12px;border-bottom:1px solid rgba(255,255,255,.09);background:#1e222a;color:#d7dde5;font-size:11px;font-weight:700}.ls-compare-source{flex:0 0 auto;padding:3px 6px;border-radius:4px;background:#334155;color:#f8fafc;font-size:10px}.ls-compare-source.online{background:#0f766e}.ls-compare-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ls-foot{min-height:44px;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:0 16px;border-top:1px solid var(--ls-border);background:var(--ls-bg);color:#536274;font-size:12px}.ls-foot-status{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:center}
.ls-delete-option{min-height:44px;display:inline-flex;align-items:center;gap:7px;white-space:nowrap;color:#334155;font-size:12px;font-weight:650;cursor:pointer}.ls-delete-option input{width:16px;height:16px;margin:0;accent-color:var(--ls-primary)}
.ls-toast{position:fixed;left:50%;top:72px;z-index:2147483640;width:min(440px,calc(100vw - 32px));padding:12px 14px;border-radius:7px;background:#182235;color:#f8fafc;box-shadow:0 18px 44px rgba(0,0,0,.32);transform:translate(-50%,-10px);opacity:0;transition:opacity .18s ease,transform .18s ease;font:13px/1.45 Arial,"Microsoft YaHei",sans-serif}.ls-toast.show{opacity:1;transform:translate(-50%,0)}
.ls-panel button:focus-visible,.ls-panel input:focus-visible,.ls-panel select:focus-visible{outline:3px solid rgba(37,99,235,.35);outline-offset:2px}
@media (max-width:860px){.ls-panel{height:min(860px,95vh);max-height:95vh}.ls-toolbar{grid-template-columns:minmax(0,1fr) 140px auto}.ls-debug-search{grid-column:3}.ls-body.is-preview-open,.ls-body.is-compare-open{grid-template-columns:1fr}.ls-body.is-preview-open .ls-results,.ls-body.is-compare-open .ls-results{display:none}.ls-preview{min-height:0}.ls-compare-grid{grid-template-columns:1fr 1fr}.ls-row{grid-template-columns:minmax(0,1fr) auto}.ls-row-actions{grid-column:1/-1;justify-content:flex-start}.ls-small{height:44px}}
@media (max-width:560px){.ls-modal{padding:0}.ls-panel{width:100vw;height:100dvh;max-height:100dvh;border:0;border-radius:0}.ls-head{padding:8px 12px}.ls-toolbar{grid-template-columns:1fr 1fr;padding:10px 12px}.ls-query-field{grid-column:1/-1}.ls-input,.ls-select,.ls-compare-select{font-size:16px}.ls-search{grid-column:1}.ls-debug-search{grid-column:2}.ls-tabs{padding:0 12px}.ls-results{padding:10px 12px!important}.ls-row{grid-template-columns:minmax(0,1fr) auto;padding:10px}.ls-ext{align-self:start}.ls-row-actions{width:100%}.ls-row-actions .ls-small{flex:1}.ls-compare-tools{grid-template-columns:1fr}.ls-compare-tools .ls-action{height:44px}.ls-compare-grid{grid-template-columns:1fr;overflow-y:auto}.ls-compare-pane{min-height:46vh}.ls-compare-pane+.ls-compare-pane{border-left:0;border-top:1px solid rgba(255,255,255,.12)}.ls-foot{padding:0 12px}.ls-source-label{display:none}.ls-foot-status{text-align:right}}
@media (prefers-reduced-motion:reduce){.ls-row,.ls-toast{transition:none}}
`;
        (document.head || document.documentElement).appendChild(style);
    }

    function showToast(text) {
        document.querySelector('.ls-toast')?.remove();
        const el = document.createElement('div');
        el.className = 'ls-toast';
        el.setAttribute('role', 'status');
        el.setAttribute('aria-live', 'polite');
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
        const root = document.getElementById(ROOT_ID);
        root?.setAttribute('aria-busy', String(value));
        root?.querySelectorAll('.ls-action,.ls-small,.ls-tab,.ls-input,.ls-select,.ls-compare-select').forEach(control => {
            control.disabled = value && control.dataset.keepEnabled !== '1';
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

    function syncTabs() {
        const root = document.getElementById(ROOT_ID);
        if (!root) return;
        root.querySelectorAll('.ls-tab').forEach(tab => {
            tab.setAttribute('aria-selected', String(tab.dataset.view === state.view));
        });
        const onlineCount = root.querySelector('.ls-online-count');
        const localCount = root.querySelector('.ls-local-count');
        if (onlineCount) onlineCount.textContent = String(state.items.length);
        if (localCount) localCount.textContent = state.localLoaded ? String(state.localItems.length) : '-';
    }

    function closePreview() {
        state.previewRequestId += 1;
        state.previewMode = 'closed';
        const body = document.querySelector('.ls-body');
        const preview = document.querySelector('.ls-preview');
        body?.classList.remove('is-preview-open', 'is-compare-open');
        if (preview) {
            preview.hidden = true;
            preview.setAttribute('aria-hidden', 'true');
            preview.innerHTML = '';
        }
    }

    function openPreview(mode) {
        state.previewMode = mode;
        const body = document.querySelector('.ls-body');
        const preview = document.querySelector('.ls-preview');
        if (!body || !preview) return;
        body.classList.toggle('is-preview-open', mode === 'single');
        body.classList.toggle('is-compare-open', mode === 'compare');
        preview.hidden = false;
        preview.setAttribute('aria-hidden', 'false');
    }

    function setActiveView(view) {
        state.view = view === 'local' ? 'local' : 'online';
        closePreview();
        syncTabs();
        if (state.view === 'local') {
            setSourceLabel('来源：本地字幕');
            setStatus(`本地字幕 ${state.localItems.length} 条`);
            renderLocalResults();
        } else {
            setSourceLabel('来源：迅雷字幕');
            setStatus(`在线字幕 ${state.items.length} 条${state.query ? ` · ${state.query}` : ''}`);
            renderResults();
        }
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

    function isLocalPreviewable(item) {
        return (item?.Previewable ?? item?.previewable) !== false;
    }

    function getComparableLocalItem() {
        if (state.selectedLocalItem && isLocalPreviewable(state.selectedLocalItem)) {
            return state.selectedLocalItem;
        }
        return state.localItems.find(isLocalPreviewable) || null;
    }

    function hasComparableLocal() {
        return Boolean(getComparableLocalItem());
    }

    function markSelectedRows() {
        document.querySelectorAll('.ls-row').forEach(row => {
            const index = Number(row.dataset.index);
            const selected = state.view === 'online'
                ? state.items[index] === state.selectedItem
                : state.localItems[index] === state.selectedLocalItem;
            row.classList.toggle('is-selected', selected);
        });
    }

    function renderResults(message) {
        const container = document.querySelector('.ls-results');
        if (!container) return;
        container.innerHTML = '';
        syncTabs();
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
        state.items.forEach((item, index) => {
            const row = document.createElement('div');
            row.className = 'ls-row';
            row.dataset.index = String(index);
            row.classList.toggle('is-selected', item === state.selectedItem);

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
            preview.className = 'ls-small preview';
            preview.textContent = '预览';
            preview.addEventListener('click', () => previewItem(item));

            actions.appendChild(preview);
            if (hasComparableLocal()) {
                const compare = document.createElement('button');
                compare.type = 'button';
                compare.className = 'ls-small compare';
                compare.textContent = state.previewMode === 'compare'
                    ? (item === state.selectedItem ? '当前' : '切换')
                    : '对比';
                compare.addEventListener('click', () => compareItem(item));
                actions.appendChild(compare);
            }

            const download = document.createElement('button');
            download.type = 'button';
            download.className = 'ls-small download';
            download.textContent = '下载';
            download.addEventListener('click', () => downloadItem(item));

            actions.appendChild(download);
            row.append(text, ext, actions);
            container.appendChild(row);
        });
        syncTabs();
    }

    function renderLocalResults(message) {
        const container = document.querySelector('.ls-results');
        if (!container) return;
        container.innerHTML = '';
        syncTabs();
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
        state.localItems.forEach((item, index) => {
            const row = document.createElement('div');
            row.className = 'ls-row';
            row.dataset.index = String(index);
            row.classList.toggle('is-selected', item === state.selectedLocalItem);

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
            if (isLocalPreviewable(item) && state.items.length) {
                const base = document.createElement('button');
                base.type = 'button';
                base.className = 'ls-small compare';
                base.textContent = item === getComparableLocalItem() ? '对比基准' : '设为基准';
                base.addEventListener('click', () => {
                    state.selectedLocalItem = item;
                    renderLocalResults();
                    showToast('已选择本地对比基准');
                });
                actions.append(base);
            }
            row.append(text, ext, actions);
            container.appendChild(row);
        });
        syncTabs();
    }

    function createPreviewHeader(eyebrow, title) {
        const head = document.createElement('div');
        head.className = 'ls-preview-head';
        const titleWrap = document.createElement('div');
        titleWrap.className = 'ls-preview-title-wrap';
        const source = document.createElement('div');
        source.className = 'ls-preview-eyebrow';
        source.textContent = eyebrow || '字幕预览';
        const label = document.createElement('div');
        label.className = 'ls-preview-title';
        label.textContent = title || '未命名字幕';
        label.title = label.textContent;
        titleWrap.append(source, label);
        const actions = document.createElement('div');
        actions.className = 'ls-preview-head-actions';
        const close = document.createElement('button');
        close.type = 'button';
        close.className = 'ls-preview-close';
        close.title = '关闭预览';
        close.setAttribute('aria-label', '关闭预览');
        close.textContent = '×';
        close.addEventListener('click', closePreview);
        actions.appendChild(close);
        head.append(titleWrap, actions);
        return { head, actions };
    }

    function renderPreviewLoading(title, mode, eyebrow) {
        openPreview(mode || 'single');
        const preview = document.querySelector('.ls-preview');
        if (!preview) return;
        preview.innerHTML = '';
        const { head } = createPreviewHeader(eyebrow || '字幕预览', title);
        const empty = document.createElement('div');
        empty.className = 'ls-preview-empty';
        empty.textContent = '正在读取字幕内容...';
        preview.append(head, empty);
    }

    function renderSinglePreview(title, text, options) {
        openPreview('single');
        const preview = document.querySelector('.ls-preview');
        if (!preview) return;
        preview.innerHTML = '';
        const { head, actions } = createPreviewHeader(options?.eyebrow || '字幕预览', title);
        if (options?.item) {
            const download = document.createElement('button');
            download.type = 'button';
            download.className = 'ls-action';
            download.textContent = '下载';
            download.addEventListener('click', () => downloadItem(options.item));
            actions.prepend(download);
        }
        const content = document.createElement('div');
        content.className = 'ls-preview-content';
        if (options?.message) {
            const empty = document.createElement('div');
            empty.className = 'ls-preview-empty';
            empty.textContent = options.message;
            content.appendChild(empty);
        } else {
            const pre = document.createElement('pre');
            pre.className = 'ls-pre';
            pre.textContent = String(text || '') || '字幕内容为空';
            content.appendChild(pre);
        }
        preview.append(head, content);
    }

    function buildComparePane(kind, name, result) {
        const pane = document.createElement('section');
        pane.className = 'ls-compare-pane';
        const label = document.createElement('div');
        label.className = 'ls-compare-label';
        const source = document.createElement('span');
        source.className = `ls-compare-source${kind === '在线' ? ' online' : ''}`;
        source.textContent = kind;
        const fileName = document.createElement('span');
        fileName.className = 'ls-compare-name';
        fileName.textContent = name || '未命名字幕';
        fileName.title = fileName.textContent;
        label.append(source, fileName);
        if (result?.message) {
            const empty = document.createElement('div');
            empty.className = 'ls-preview-empty';
            empty.textContent = result.message;
            pane.append(label, empty);
        } else {
            const pre = document.createElement('pre');
            pre.className = 'ls-pre';
            pre.textContent = String(result?.text || '') || '字幕内容为空';
            pane.append(label, pre);
        }
        return pane;
    }

    function enableSynchronizedCompareScroll(container) {
        const scrollers = Array.from(container.querySelectorAll('.ls-pre'));
        if (scrollers.length < 2) return;

        let activeSource = null;
        let releaseFrame = 0;
        scrollers.forEach(source => {
            source.addEventListener('scroll', () => {
                if (activeSource && activeSource !== source) return;
                activeSource = source;

                const sourceRange = source.scrollHeight - source.clientHeight;
                const rawProgress = sourceRange > 0 ? source.scrollTop / sourceRange : 0;
                const progress = Math.max(0, Math.min(1, rawProgress));
                scrollers.forEach(target => {
                    if (target === source) return;
                    const targetRange = target.scrollHeight - target.clientHeight;
                    const nextScrollTop = progress * Math.max(0, targetRange);
                    if (Math.abs(target.scrollTop - nextScrollTop) > 0.5) {
                        target.scrollTop = nextScrollTop;
                    }
                });

                cancelAnimationFrame(releaseFrame);
                releaseFrame = requestAnimationFrame(() => {
                    activeSource = null;
                });
            }, { passive: true });
        });
    }

    function renderComparison(onlineItem, localItem, onlineResult, localResult) {
        openPreview('compare');
        const preview = document.querySelector('.ls-preview');
        if (!preview) return;
        preview.innerHTML = '';
        const onlineName = onlineItem.Name || onlineItem.name || '在线字幕';
        const { head } = createPreviewHeader('字幕对比', onlineName);
        const tools = document.createElement('div');
        tools.className = 'ls-compare-tools';
        const field = document.createElement('label');
        field.className = 'ls-field';
        const fieldLabel = document.createElement('span');
        fieldLabel.className = 'ls-field-label';
        fieldLabel.textContent = '本地对比基准';
        const select = document.createElement('select');
        select.className = 'ls-compare-select';
        state.localItems.filter(isLocalPreviewable).forEach((item, index) => {
            const option = document.createElement('option');
            option.value = String(state.localItems.indexOf(item));
            option.textContent = item.FileName || item.fileName || `本地字幕 ${index + 1}`;
            option.selected = item === localItem;
            select.appendChild(option);
        });
        select.addEventListener('change', () => {
            const nextLocal = state.localItems[Number(select.value)];
            if (nextLocal) compareItem(onlineItem, nextLocal);
        });
        field.append(fieldLabel, select);
        const replace = document.createElement('button');
        replace.type = 'button';
        replace.className = 'ls-action danger';
        replace.textContent = '下载并替换';
        replace.title = '删除当前影片的旧字幕后保存此在线字幕';
        replace.addEventListener('click', () => downloadItem(onlineItem, { replace: true }));
        tools.append(field, replace);
        const grid = document.createElement('div');
        grid.className = 'ls-compare-grid';
        grid.append(
            buildComparePane('本地', localItem.FileName || localItem.fileName, localResult),
            buildComparePane('在线', onlineName, onlineResult)
        );
        preview.append(head, tools, grid);
        enableSynchronizedCompareScroll(grid);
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
            setActiveView('online');
            renderResults('请输入番号');
            setStatus('请输入番号后搜索');
            return;
        }
        if (input) input.value = query;
        state.query = query;
        state.items = [];
        state.selectedItem = null;
        state.view = 'online';
        closePreview();
        syncTabs();
        setSourceLabel('来源：迅雷字幕');
        setBusy(true);
        setStatus('正在搜索...');
        renderResults('正在搜索字幕...');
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

    async function loadLocalSubtitles(options) {
        const activate = options?.activate !== false;
        const quiet = options?.quiet === true;
        if (activate) {
            state.view = 'local';
            closePreview();
            syncTabs();
            setSourceLabel('来源：本地字幕');
        }
        if (!quiet) {
            setBusy(true);
            setStatus('正在读取本地字幕...');
            if (state.view === 'local') renderLocalResults('正在读取本地字幕...');
        }
        try {
            const json = await apiFetch(`${API_ROOT}/Local`, { params: { ItemId: state.itemId } });
            state.localItems = readList(json);
            state.localLoaded = true;
            if (!state.localItems.includes(state.selectedLocalItem) || !isLocalPreviewable(state.selectedLocalItem)) {
                state.selectedLocalItem = state.localItems.find(isLocalPreviewable) || null;
            }
            syncTabs();
            if (state.view === 'local') renderLocalResults();
            else if (state.items.length) renderResults();
            const stem = json.FileStem ?? json.fileStem ?? '';
            if (!quiet) setStatus(`本地字幕 ${state.localItems.length} 条${stem ? ` · ${stem}` : ''}`);
        } catch (err) {
            state.localItems = [];
            state.localLoaded = true;
            syncTabs();
            if (!quiet && state.view === 'local') renderLocalResults(err.message || '本地字幕读取失败');
            if (!quiet) setStatus('本地字幕读取失败');
        } finally {
            if (!quiet) setBusy(false);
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
        setSourceLabel('来源：诊断');
        const requestId = ++state.previewRequestId;
        setBusy(true);
        setStatus('正在诊断搜索...');
        renderPreviewLoading('搜索接口诊断', 'single', '诊断');
        try {
            const json = await jsonPost(`${API_ROOT}/DebugSearch`, { ItemId: state.itemId, Query: query });
            if (requestId !== state.previewRequestId) return;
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
            renderSinglePreview('诊断结果', report, { eyebrow: '诊断' });
            setStatus(`诊断完成 · 解析 ${json.ParsedItemCount ?? json.parsedItemCount ?? '-'} 条 · 展示 ${items.length} 条`);
        } catch (err) {
            if (requestId !== state.previewRequestId) return;
            renderSinglePreview('诊断失败', '', { eyebrow: '诊断', message: err.stack || err.message || String(err) });
            setStatus('诊断失败');
        } finally {
            setBusy(false);
        }
    }

    async function previewItem(item) {
        state.selectedItem = item;
        markSelectedRows();
        const requestId = ++state.previewRequestId;
        setBusy(true);
        setStatus('正在读取预览...');
        renderPreviewLoading(item.Name || item.name, 'single', '在线字幕');
        try {
            const json = await jsonPost(`${API_ROOT}/Preview`, {
                Url: item.Url || item.url,
                Name: item.Name || item.name,
                Ext: item.Ext || item.ext
            });
            if (requestId !== state.previewRequestId) return;
            const previewable = json.Previewable ?? json.previewable;
            if (previewable === false) {
                renderSinglePreview(item.Name || item.name, '', {
                    eyebrow: '在线字幕',
                    item,
                    message: '该格式暂不支持预览，可以直接下载'
                });
            } else {
                renderSinglePreview(item.Name || item.name, readText(json), { eyebrow: '在线字幕', item });
            }
            setStatus('预览完成');
        } catch (err) {
            if (requestId !== state.previewRequestId) return;
            renderSinglePreview(item.Name || item.name, '', { eyebrow: '在线字幕', message: err.message || '预览失败' });
            setStatus('预览失败');
        } finally {
            setBusy(false);
        }
    }

    async function previewLocalItem(item) {
        state.selectedLocalItem = item;
        markSelectedRows();
        const fileName = item.FileName || item.fileName;
        const requestId = ++state.previewRequestId;
        setBusy(true);
        setStatus('正在读取本地预览...');
        renderPreviewLoading(fileName, 'single', '本地字幕');
        try {
            const json = await jsonPost(`${API_ROOT}/LocalPreview`, {
                ItemId: state.itemId,
                FileName: fileName
            });
            if (requestId !== state.previewRequestId) return;
            const previewable = json.Previewable ?? json.previewable;
            if (previewable === false) {
                renderSinglePreview(fileName, '', { eyebrow: '本地字幕', message: '该本地字幕格式暂不支持预览' });
            } else {
                renderSinglePreview(fileName, readText(json), { eyebrow: '本地字幕' });
            }
            setStatus('本地预览完成');
        } catch (err) {
            if (requestId !== state.previewRequestId) return;
            renderSinglePreview(fileName, '', { eyebrow: '本地字幕', message: err.message || '本地预览失败' });
            setStatus('本地预览失败');
        } finally {
            setBusy(false);
        }
    }

    async function getOnlinePreview(item) {
        const json = await jsonPost(`${API_ROOT}/Preview`, {
            Url: item.Url || item.url,
            Name: item.Name || item.name,
            Ext: item.Ext || item.ext
        });
        return (json.Previewable ?? json.previewable) === false
            ? { message: '该在线字幕格式不支持文本对比' }
            : { text: readText(json) };
    }

    async function getLocalPreview(item) {
        const fileName = item.FileName || item.fileName;
        const json = await jsonPost(`${API_ROOT}/LocalPreview`, {
            ItemId: state.itemId,
            FileName: fileName
        });
        return (json.Previewable ?? json.previewable) === false
            ? { message: '该本地字幕格式不支持文本对比' }
            : { text: readText(json) };
    }

    async function compareItem(item, requestedLocalItem) {
        const localItem = requestedLocalItem || getComparableLocalItem();
        if (!localItem) {
            showToast('当前影片没有可预览的本地字幕');
            return;
        }
        state.view = 'online';
        state.selectedItem = item;
        state.selectedLocalItem = localItem;
        state.previewMode = 'compare';
        syncTabs();
        renderResults();
        const requestId = ++state.previewRequestId;
        setBusy(true);
        setStatus('正在加载对比内容...');
        renderPreviewLoading(item.Name || item.name, 'compare', '字幕对比');
        const [onlineSettled, localSettled] = await Promise.allSettled([
            getOnlinePreview(item),
            getLocalPreview(localItem)
        ]);
        if (requestId !== state.previewRequestId) {
            setBusy(false);
            return;
        }
        const onlineResult = onlineSettled.status === 'fulfilled'
            ? onlineSettled.value
            : { message: onlineSettled.reason?.message || '在线字幕读取失败' };
        const localResult = localSettled.status === 'fulfilled'
            ? localSettled.value
            : { message: localSettled.reason?.message || '本地字幕读取失败' };
        renderComparison(item, localItem, onlineResult, localResult);
        setStatus('对比已就绪，可切换在线结果或本地基准');
        setBusy(false);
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

    async function downloadItem(item, options) {
        const lang = document.querySelector('.ls-select')?.value || 'chs';
        const replacing = options?.replace === true;
        const deleteExisting = replacing || document.querySelector('.ls-delete-existing')?.checked !== false;
        setBusy(true);
        setStatus(replacing ? '正在下载并替换本地字幕...' : '正在下载并保存字幕...');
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
            const suffix = deletedCount ? `，已清理 ${deletedCount} 个旧字幕` : '';
            setStatus(`已保存 ${fileName}${suffix}，正在刷新页面...`);
            showToast(`${replacing ? '已替换' : '已保存'}字幕：${fileName}${suffix}`);
            window.setTimeout(() => window.location.reload(), 900);
        } catch (err) {
            setStatus(err.message || '字幕下载失败');
            showToast(err.message || '字幕下载失败');
        } finally {
            setBusy(false);
        }
    }

    function enableInnerScroll(root) {
        root.querySelectorAll('.ls-results, .ls-preview, .ls-pre, .ls-compare-grid').forEach(el => {
            el.addEventListener('wheel', event => event.stopPropagation(), { passive: true });
            el.addEventListener('touchmove', event => event.stopPropagation(), { passive: true });
        });
    }

    function closeModal() {
        document.getElementById(ROOT_ID)?.remove();
        document.removeEventListener('keydown', onKeydown, true);
    }

    function onKeydown(event) {
        if (event.key !== 'Escape') return;
        if (state.previewMode !== 'closed') closePreview();
        else closeModal();
    }

    function openModal() {
        injectStyle();
        closeModal();
        state.itemId = getCurrentItemId();
        state.itemInfo = null;
        state.items = [];
        state.localItems = [];
        state.selectedItem = null;
        state.selectedLocalItem = null;
        state.view = 'online';
        state.previewMode = 'closed';
        state.localLoaded = false;

        const root = document.createElement('div');
        root.id = ROOT_ID;
        root.className = 'ls-modal';
        root.innerHTML = `
<section class="ls-panel" role="dialog" aria-modal="true" aria-labelledby="ls-dialog-title">
  <div class="ls-head">
    <div class="ls-title-wrap">
      <div class="ls-title" id="ls-dialog-title">字幕管理</div>
      <div class="ls-subtitle">正在读取媒体信息...</div>
    </div>
    <button class="ls-close" type="button" title="关闭" aria-label="关闭字幕管理">×</button>
  </div>
  <div class="ls-toolbar">
    <label class="ls-field ls-query-field"><span class="ls-field-label">番号</span><input class="ls-input" type="text" placeholder="输入番号"></label>
    <label class="ls-field"><span class="ls-field-label">保存语言</span><select class="ls-select"></select></label>
    <button class="ls-action ls-search" type="button">搜索字幕</button>
    <button class="ls-action secondary ls-debug-search" type="button">诊断</button>
  </div>
  <div class="ls-tabs" role="tablist" aria-label="字幕来源">
    <button class="ls-tab" type="button" role="tab" data-view="online" aria-selected="true">在线字幕 <span class="ls-count ls-online-count">0</span></button>
    <button class="ls-tab" type="button" role="tab" data-view="local" aria-selected="false">本地字幕 <span class="ls-count ls-local-count">-</span></button>
  </div>
  <div class="ls-body">
    <div class="ls-results"><div class="ls-status">正在读取媒体信息...</div></div>
    <aside class="ls-preview" aria-label="字幕预览" aria-hidden="true" hidden></aside>
  </div>
  <div class="ls-foot">
    <label class="ls-delete-option"><input class="ls-delete-existing" type="checkbox" checked>下载前删除旧字幕</label>
    <span class="ls-foot-status" role="status" aria-live="polite">准备中</span>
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
        root.querySelector('.ls-debug-search')?.addEventListener('click', debugSearch);
        root.querySelectorAll('.ls-tab').forEach(tab => {
            tab.addEventListener('click', () => {
                const view = tab.dataset.view;
                if (view === 'local' && !state.localLoaded) loadLocalSubtitles({ activate: true });
                else setActiveView(view);
            });
        });
        root.querySelector('.ls-input')?.addEventListener('keydown', event => {
            if (event.key === 'Enter') searchSubtitles();
        });

        const select = root.querySelector('.ls-select');
        LANGUAGES.forEach(lang => {
            const option = document.createElement('option');
            option.value = lang.code;
            option.textContent = lang.label;
            select.appendChild(option);
        });

        root.querySelector('.ls-input')?.focus();
        loadItemInfo()
            .then(async query => {
                await loadLocalSubtitles({ activate: false, quiet: true });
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
