/**
 * Story Book — главы из переписки.
 *
 * Режет чат SillyTavern на главы по N сообщений и складывает их в базу Notion
 * как страницы-статьи. Второй шаг — литерализация: выбранная модель (или
 * отдельный профиль подключения) переписывает сырой лог в главу книги.
 *
 * Расширение самостоятельное: свой токен, своя база, свой профиль. С
 * lorebook-sync не связано.
 */

import { extension_settings, getContext } from '../../../extensions.js';
import { getRequestHeaders, generateQuietPrompt } from '../../../../script.js';
import { ConnectionManagerRequestService } from '../../shared.js';
import { DEFAULT_STYLE, bookKey, syncBook, literalizeBook, explainNotionError, usablePositions, extractChapterImages, describeImages } from './book.js';
import { createBookStore } from './store.js';
import { initBookUi } from './ui.js';

const MODULE_NAME = 'story-book';
let EXT_VERSION = '0.4.2';
const NOTION_API = 'https://api.notion.com/v1';
const NOTION_VERSION = '2022-06-28';
// Глава из пяти сообщений легко упирается в дефолтный лимит ответа: режем её словами модели, а не лимитом.
// Глава из пяти сообщений редко требует больше 3к токенов, но прозаическая модель
// с длинными абзацами упиралась в 3000 и обрывала главу на полуслове.
// Глава из десяти сообщений с длинными абзацами упиралась и в 6000: подняли до 8000.
// Если обрыв повторяется — дело не в лимите, а в размере главы: уменьши «Сообщений в главе».
const CHAPTER_TOKENS = 8000;
const defaultSettings = Object.freeze({
    token: '',
    parentPageId: '',
    bookDb: '',
    perChapter: 5,
    style: DEFAULT_STYLE,
    profileId: '',
    // Затемнение под модальными окнами (фандом, обрезка обложки): 0 — прозрачно, 1 — плотно.
    overlayOpacity: 0.55,
    covers: {},
    // Фандом на книгу (персонаж + чат), для сортировки книг в Notion.
    fandoms: {},
    // Во время игры: сами нарезаем новые главы и, если попросили, сразу литерализуем.
    autoSlice: false,
    autoLiterize: false,
});

function getSettings() {
    if (!extension_settings[MODULE_NAME]) {
        extension_settings[MODULE_NAME] = structuredClone(defaultSettings);
    }
    const settings = extension_settings[MODULE_NAME];
    for (const key of Object.keys(defaultSettings)) {
        if (!Object.hasOwn(settings, key)) {
            settings[key] = defaultSettings[key];
        }
    }
    return settings;
}

function persist() {
    const context = getContext();
    try {
        if (typeof context.saveSettingsDebounced === 'function') {
            context.saveSettingsDebounced();
        }
    } catch (err) {
        console.warn('Story Book: saveSettings failed', err);
    }
}

/* ------------------------------------------------------------------ */
/* Лог и статус                                                        */
/* ------------------------------------------------------------------ */

function timestamp() {
    const now = new Date();
    return [now.getHours(), now.getMinutes(), now.getSeconds()]
        .map(value => String(value).padStart(2, '0'))
        .join(':');
}

const SB_MOTION_QUERY = '(prefers-reduced-motion: reduce)';
function prefersReducedMotion() {
    try { return window.matchMedia(SB_MOTION_QUERY).matches; } catch (err) { return false; }
}

function sbMorphText(el, text, ms) {
    if (!el) return;
    const prev = el.textContent;
    if (prev === text) return;
    if (prefersReducedMotion() || typeof el.animate !== 'function') {
        el.textContent = text;
        return;
    }
    const duration = ms || 170;
    const token = String((Number(el.dataset.sbMorphToken) || 0) + 1);
    el.dataset.sbMorphToken = token;
    const out = el.animate(
        [{ opacity: 1, filter: 'blur(0)', transform: 'translateY(0)' }, { opacity: 0, filter: 'blur(3px)', transform: 'translateY(-2px)' }],
        { duration: Math.round(duration * 0.5), easing: 'ease-in', fill: 'forwards' },
    );
    out.finished.then(function () {
        if (el.dataset.sbMorphToken !== token) return;
        el.textContent = text;
        const back = el.animate(
            [{ opacity: 0, filter: 'blur(3px)', transform: 'translateY(2px)' }, { opacity: 1, filter: 'blur(0)', transform: 'translateY(0)' }],
            { duration: Math.round(duration * 0.7), easing: 'cubic-bezier(.22,1,.36,1)' },
        );
        back.finished.then(function () { if (el.dataset.sbMorphToken === token) out.cancel && out.cancel(); }).catch(function () {});
    }).catch(function () {
        if (el.dataset.sbMorphToken === token) el.textContent = text;
    });
}

const SB_ACTION_ICON = '<span class="sb-ico" aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false">'
    + '<circle class="sb-ico-track" cx="12" cy="12" r="8.5"/>'
    + '<circle class="sb-ico-arc" cx="12" cy="12" r="8.5"/>'
    + '<path class="sb-ico-check" d="M7.5 12.5l3 3 6-6.5"/>'
    + '<path class="sb-ico-x" d="M8.5 8.5l7 7M15.5 8.5l-7 7"/>'
    + '</svg></span>';

const SB_BUSY_SELECTOR = '#sb_sync, #sb_literalize, #sb_create, #sb_refresh, #sb_rewrite, #sb_equip';

function ensureSbIcon(el) {
    if (el && !el.querySelector(':scope > .sb-ico')) el.insertAdjacentHTML('afterbegin', SB_ACTION_ICON);
}

function setSbButtonState(el, state, resetMs) {
    if (!el) return;
    ensureSbIcon(el);
    clearTimeout(el._sbResetTimer);
    el.dataset.sbState = state;
    el.setAttribute('aria-busy', state === 'busy' ? 'true' : 'false');
    if (state === 'done' || state === 'error') {
        el._sbResetTimer = setTimeout(function () {
            if (el.dataset.sbState === state) el.dataset.sbState = 'idle';
        }, resetMs || 1200);
    }
}

let sbBusyTrigger = null;
document.addEventListener('click', function (event) {
    const button = event.target && event.target.closest ? event.target.closest(SB_BUSY_SELECTOR) : null;
    if (button) sbBusyTrigger = button;
}, true);

function setStatus(text, kind) {
    const area = document.getElementById('sb_log');
    if (!area) {
        console.log('Story Book:', text);
        return;
    }
    const line = document.createElement('div');
    line.className = 'sb-line sb-' + (kind || 'info');
    line.textContent = '[' + timestamp() + '] ' + text;
    area.appendChild(line);
    let extra = area.childElementCount - 300;
    while (extra-- > 0 && area.firstElementChild) {
        area.firstElementChild.remove();
    }
    // без чтения scrollHeight: браузер сам ограничивает значение максимумом
    area.scrollTop = 1e9;
}

function setProgress(text) {
    const el = document.getElementById('sb_progress');
    if (el) sbMorphText(el, text || '', 140);
}

function setBusy(busy) {
    jQuery(SB_BUSY_SELECTOR).each(function () {
        const el = this;
        el.classList.toggle('disabled', busy);
        el.setAttribute('aria-disabled', busy ? 'true' : 'false');
        ensureSbIcon(el);
    });
    const panel = document.querySelector('.story-book-settings');
    if (panel) panel.classList.toggle('is-busy', busy);
    if (busy) {
        if (sbBusyTrigger && sbBusyTrigger.isConnected) setSbButtonState(sbBusyTrigger, 'busy');
    } else {
        if (sbBusyTrigger && sbBusyTrigger.isConnected) setSbButtonState(sbBusyTrigger, 'done');
        sbBusyTrigger = null;
    }
}

/* ------------------------------------------------------------------ */
/* Notion API                                                          */
/* ------------------------------------------------------------------ */

async function notionRequest(path, options) {
    const opts = options || {};
    const settings = getSettings();
    const headers = Object.assign(
        {
            'Authorization': 'Bearer ' + settings.token,
            'Notion-Version': NOTION_VERSION,
        },
        opts.headers || {},
    );
    if (opts.body) {
        headers['Content-Type'] = 'application/json';
    }

    // Notion allows roughly 3 requests per second; retry politely on 429.
    for (let attempt = 0; ; attempt++) {
        const response = await fetch(NOTION_API + path, {
            method: opts.method || 'GET',
            headers,
            body: opts.body ? JSON.stringify(opts.body) : undefined,
        });

        if ((response.status === 429 || response.status >= 500) && attempt < 4) {
            const retryAfter = Number(response.headers.get('retry-after') || '1');
            const wait = Math.min(30000, Math.max(700, retryAfter * 1000));
            await new Promise(function (resolve) {
                setTimeout(resolve, wait);
            });
            continue;
        }

        const text = await response.text();
        let data = {};
        if (text) {
            try {
                data = JSON.parse(text);
            } catch (err) {
                data = { message: text };
            }
        }

        if (!response.ok) {
            const message = (data && data.message) ? data.message : ('Notion HTTP ' + response.status);
            throw new Error(message);
        }

        return data;
    }
}

async function listDatabases() {
    const items = [];
    let cursor = undefined;

    for (;;) {
        const body = { filter: { value: 'database', property: 'object' }, page_size: 100 };
        if (cursor) {
            body.start_cursor = cursor;
        }
        const data = await notionRequest('/search', { method: 'POST', body });
        for (const item of (data.results || [])) {
            items.push({
                id: item.id,
                title: (item.title || []).map(function (part) {
                    return part.plain_text || '';
                }).join('').trim(),
            });
        }
        if (!data.has_more) {
            break;
        }
        cursor = data.next_cursor;
    }

    return items;
}

function shortId(id) {
    const value = String(id || '');
    return value.length > 6 ? '…' + value.slice(-6) : value;
}

/* ------------------------------------------------------------------ */
/* Маркеры и блоки страницы                                            */
/* ------------------------------------------------------------------ */

const SYNC_PROPERTY = 'Sync';

function encodeMarker(data) {
    return '⟦ls:v1 ' + Object.keys(data).map(function (key) {
        return key + '=' + data[key];
    }).join(' ') + '⟧';
}

function parseMarker(text) {
    const match = /^⟦ls:v1\s+(.+?)⟧$/.exec(String(text || '').trim());
    if (!match) {
        return null;
    }
    const result = {};
    for (const pair of match[1].split(/\s+/)) {
        const eq = pair.indexOf('=');
        if (eq > 0) {
            result[pair.slice(0, eq)] = pair.slice(eq + 1);
        }
    }
    return result;
}

function readMarker(page) {
    const property = page && page.properties && page.properties[SYNC_PROPERTY];
    if (!property || !Array.isArray(property.rich_text)) {
        return null;
    }
    const text = property.rich_text.map(function (part) {
        return part.plain_text || (part.text && part.text.content) || '';
    }).join('');
    return parseMarker(text);
}

async function writeMarker(pageId, data) {
    await notionRequest('/pages/' + pageId, {
        method: 'PATCH',
        body: {
            properties: {
                [SYNC_PROPERTY]: {
                    rich_text: [{ type: 'text', text: { content: encodeMarker(data) } }],
                },
            },
        },
    });
}

function richText(content) {
    const value = String(content == null ? '' : content);
    const parts = [];
    let rest = value;
    while (rest.length > 0) {
        parts.push({ type: 'text', text: { content: rest.slice(0, 1900) } });
        rest = rest.slice(1900);
    }
    if (parts.length === 0) {
        parts.push({ type: 'text', text: { content: '' } });
    }
    return parts;
}

function headingBlock(text) {
    return {
        object: 'block',
        type: 'heading_3',
        heading_3: { rich_text: richText(String(text).slice(0, 1900)) },
    };
}

function paragraphBlock(text, italic) {
    const marks = italic ? { italic: true, color: 'gray' } : undefined;
    return {
        object: 'block',
        type: 'paragraph',
        paragraph: {
            // Абзац из 1900+ символов раньше молча терял хвост: один rich_text
            // держит 2000, поэтому длинный текст режем на части, а не обрезаем.
            rich_text: richText(text).map(part => ({ ...part, annotations: marks })),
        },
    };
}

async function appendBlocks(pageId, blocks) {
    for (let index = 0; index < blocks.length; index += 100) {
        await notionRequest('/blocks/' + pageId + '/children', {
            method: 'PATCH',
            body: { children: blocks.slice(index, index + 100) },
        });
    }
}

async function listChildBlocks(pageId) {
    const blocks = [];
    let cursor = undefined;
    for (;;) {
        const query = cursor
            ? ('?page_size=100&start_cursor=' + encodeURIComponent(cursor))
            : '?page_size=100';
        const data = await notionRequest('/blocks/' + pageId + '/children' + query);
        for (const block of (data.results || [])) {
            const payload = block[block.type] || {};
            const text = (payload.rich_text || []).map(function (part) {
                return part.plain_text || (part.text && part.text.content) || '';
            }).join('');
            blocks.push({ id: block.id, type: block.type, text });
        }
        if (!data.has_more) {
            break;
        }
        cursor = data.next_cursor;
    }
    return blocks;
}

async function listChildren(pageId) {
    const ids = [];
    let cursor = undefined;
    for (;;) {
        const query = cursor
            ? ('?page_size=100&start_cursor=' + encodeURIComponent(cursor))
            : '?page_size=100';
        const data = await notionRequest('/blocks/' + pageId + '/children' + query);
        for (const block of (data.results || [])) {
            ids.push(block.id);
        }
        if (!data.has_more) {
            break;
        }
        cursor = data.next_cursor;
    }
    return ids;
}

async function clearPage(pageId) {
    const ids = await listChildren(pageId);
    for (const id of ids) {
        try {
            await notionRequest('/blocks/' + id, { method: 'DELETE' });
        } catch (err) {
            // A block may already be gone; keep going.
        }
    }
}

async function listDatabasePages(databaseId) {
    const pages = [];
    let cursor = undefined;
    for (;;) {
        const body = { page_size: 100 };
        if (cursor) {
            body.start_cursor = cursor;
        }
        const data = await notionRequest('/databases/' + databaseId + '/query', {
            method: 'POST',
            body,
        });
        for (const page of (data.results || [])) {
            pages.push(page);
        }
        if (!data.has_more) {
            break;
        }
        cursor = data.next_cursor;
    }
    return pages;
}

function pageTitle(page) {
    const properties = (page && page.properties) || {};
    for (const key of Object.keys(properties)) {
        const property = properties[key];
        if (property && property.type === 'title' && Array.isArray(property.title)) {
            return property.title.map(function (part) {
                return part.plain_text || (part.text && part.text.content) || '';
            }).join('');
        }
    }
    return 'Untitled';
}

/* ------------------------------------------------------------------ */
/* Снапшот главы (сырой лог рядом с прозой)                            */
/* ------------------------------------------------------------------ */

const SNAPSHOT_PREFIX = '⟦ls-snapshot:v1 ';

function bytesToBase64(bytes) {
    let binary = '';
    const chunk = 0x8000;
    for (let index = 0; index < bytes.length; index += chunk) {
        binary += String.fromCharCode.apply(null, bytes.subarray(index, index + chunk));
    }
    return btoa(binary);
}

function base64ToBytes(value) {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) {
        bytes[index] = binary.charCodeAt(index);
    }
    return bytes;
}

/**
 * Снапшот может быть большим (сотни сообщений), поэтому он пакуется gzip+base64
 * в один code-блок. Без CompressionStream — обычный JSON.
 */
async function packedSnapshotBlock(kind, payload) {
    const data = { kind };
    for (const key of Object.keys(payload || {})) {
        data[key] = payload[key];
    }

    if (typeof CompressionStream !== 'function' || typeof Response !== 'function') {
        return snapshotBlock(kind, payload);
    }

    try {
        const bytes = new TextEncoder().encode(JSON.stringify(data));
        const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'));
        const buffer = new Uint8Array(await new Response(stream).arrayBuffer());
        const text = SNAPSHOT_PREFIX + 'Z' + bytesToBase64(buffer) + '⟧';
        return snapshotToggle(text);
    } catch (err) {
        console.warn('Story Book: snapshot compression failed', err);
        return snapshotBlock(kind, payload);
    }
}

const SNAPSHOT_TOGGLE_TITLE = 'Служебные данные';

/**
 * Снапшот нужен машине, а не читателю: держим его в свёрнутом toggle,
 * чтобы в главе не торчал gzip-блок.
 */
function snapshotToggle(text) {
    return {
        object: 'block',
        type: 'toggle',
        toggle: {
            rich_text: [{ type: 'text', text: { content: SNAPSHOT_TOGGLE_TITLE } }],
            children: [{
                object: 'block',
                type: 'code',
                code: { language: 'json', rich_text: richText(text) },
            }],
        },
    };
}

function snapshotBlock(kind, payload) {
    const data = { kind };
    for (const key of Object.keys(payload || {})) {
        data[key] = payload[key];
    }
    const text = SNAPSHOT_PREFIX + JSON.stringify(data) + '⟧';
    return snapshotToggle(text);
}

function decodeSnapshot(text) {
    const end = text.lastIndexOf('⟧');
    if (end < SNAPSHOT_PREFIX.length) {
        return null;
    }
    const body = text.slice(SNAPSHOT_PREFIX.length, end);
    return body;
}

async function readSnapshot(pageId) {
    const blocks = await listChildBlocks(pageId);
    for (const block of blocks) {
        if (block.type === 'code' && block.text.startsWith(SNAPSHOT_PREFIX)) {
            const data = await unpackSnapshot(block.text);
            if (data) {
                return data;
            }
        }
        // Новые снапшоты спрятаны в toggle, старые лежат сверху открытым code-блоком.
        if (block.type === 'toggle' && block.text === SNAPSHOT_TOGGLE_TITLE) {
            for (const child of await listChildBlocks(block.id)) {
                if (child.type === 'code' && child.text.startsWith(SNAPSHOT_PREFIX)) {
                    const data = await unpackSnapshot(child.text);
                    if (data) {
                        return data;
                    }
                }
            }
        }
    }
    return null;
}

async function unpackSnapshot(text) {
    const body = decodeSnapshot(text);
    if (body === null) {
        return null;
    }

    if (body.startsWith('Z')) {
        try {
            const bytes = base64ToBytes(body.slice(1));
            const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
            const plain = await new Response(stream).text();
            return JSON.parse(plain);
        } catch (err) {
            console.warn('Story Book: snapshot unpack failed', err);
            return null;
        }
    }

    try {
        return JSON.parse(body);
    } catch (err) {
        return null;
    }
}

async function replaceSnapshot(pageId, kind, payload) {
    const blocks = await listChildBlocks(pageId);
    for (const block of blocks) {
        const oldCode = block.type === 'code' && block.text.startsWith(SNAPSHOT_PREFIX);
        const oldToggle = block.type === 'toggle' && block.text === SNAPSHOT_TOGGLE_TITLE;
        if (oldCode || oldToggle) {
            try {
                await notionRequest('/blocks/' + block.id, { method: 'DELETE' });
            } catch (err) {
                console.warn('Story Book: old snapshot delete failed', err);
            }
        }
    }
    await appendBlocks(pageId, [await packedSnapshotBlock(kind, payload)]);
}

/* ------------------------------------------------------------------ */
/* Чат из SillyTavern                                                  */
/* ------------------------------------------------------------------ */

async function listCharacterChats(character) {
    const response = await fetch('/api/characters/chats', {
        method: 'POST',
        headers: getRequestHeaders(),
        body: JSON.stringify({
            avatar_url: character.avatar,
            simple: true,
        }),
    });
    if (!response.ok) {
        return [];
    }
    const data = await response.json();
    if (!Array.isArray(data)) {
        // {error: true} — у персонажа ещё нет чатов.
        return [];
    }
    return data;
}

function chatFileName(file) {
    return String((file && (file.file_name || file.file_id)) || '').replace(/\.jsonl$/i, '');
}

async function readChat(character, file) {
    const response = await fetch('/api/chats/get', {
        method: 'POST',
        headers: getRequestHeaders(),
        body: JSON.stringify({
            ch_name: character.name,
            file_name: chatFileName(file),
            avatar_url: character.avatar,
        }),
    });
    if (!response.ok) {
        return [];
    }
    const data = await response.json();
    return Array.isArray(data) ? data : [];
}

async function listCharacters() {
    const byAvatar = new Map();

    for (const character of (getContext().characters || [])) {
        if (character && character.avatar) {
            byAvatar.set(character.avatar, character);
        }
    }

    try {
        const response = await fetch('/api/characters/all', {
            method: 'POST',
            headers: getRequestHeaders(),
            body: JSON.stringify({}),
        });
        if (response.ok) {
            const list = await response.json();
            for (const character of (Array.isArray(list) ? list : [])) {
                if (character && character.avatar && !byAvatar.has(character.avatar)) {
                    byAvatar.set(character.avatar, character);
                }
            }
        }
    } catch (err) {
        console.warn('Story Book: /api/characters/all failed', err);
    }

    return Array.from(byAvatar.values());
}

function characterByAvatar(avatar) {
    const list = getContext().characters || [];
    return list.find(character => character.avatar === avatar) || { avatar, name: '' };
}

// Книга оперирует именами файлов, а readChat ждёт объект чата.
function readBookChat(character, file) {
    return readChat(character, { file_name: file });
}

/* ------------------------------------------------------------------ */
/* Модель                                                              */
/* ------------------------------------------------------------------ */

/**
 * Профиль выбирается отдельно от основного подключения: литерализация не
 * переключает чат и не жжёт дорогую модель.
 */
async function bookGenerate(prompt) {
    const profileId = getSettings().profileId;
    if (!profileId) {
        // 6-й аргумент — длина ответа: без него глава обрывается на дефолтном лимите.
        return await generateQuietPrompt(prompt, false, false, null, null, CHAPTER_TOKENS);
    }
    const response = await ConnectionManagerRequestService.sendRequest(profileId, prompt, CHAPTER_TOKENS, {
        stream: false,
        extractData: true,
        includePreset: true,
        includeInstruct: true,
    });
    // Провайдер сам говорит, что ответ обрезан лимитом — это точнее любой проверки текста.
    const reason = response && response.choices && response.choices[0] && response.choices[0].finish_reason;
    if (reason === 'length') {
        throw new Error('модель упёрлась в лимит ответа (finish_reason=length) — глава не сохранена, уменьши «Сообщений в главе» или подними лимит в профиле');
    }
    return response && response.content ? response.content : '';
}

/* ------------------------------------------------------------------ */
/* Две ступени                                                         */
/* ------------------------------------------------------------------ */

/**
 * Таверна уже нарисовала картинку к сообщению — она лежит в /user/images.
 * Грузим её в Notion двумя шагами и возвращаем upload id для image-блока.
 */
async function uploadBlob(blob, name) {
    const settings = getSettings();
    if (!settings.token) {
        return null;
    }
    const headers = {
        'Authorization': 'Bearer ' + settings.token,
        'Notion-Version': NOTION_VERSION,
    };
    const upload = await fetch(NOTION_API + '/file_uploads', {
        method: 'POST',
        headers: Object.assign({ 'Content-Type': 'application/json' }, headers),
        body: JSON.stringify({ mode: 'single_part' }),
    }).then(response => response.json());
    if (!upload || !upload.upload_url) {
        return null;
    }
    const form = new FormData();
    form.append('file', blob, name || 'illustration.jpg');
    const sent = await fetch(upload.upload_url, { method: 'POST', headers, body: form });
    return sent.ok ? upload.id : null;
}

async function uploadImage(path, name) {
    const source = String(path || '');
    // Абсолютная ссылка — например, картинка от внешнего генератора.
    const remote = /^https?:/i.test(source);
    const url = remote ? source : '/user/images/' + encodeURI(source.replace(/^\/?user\/images\//, ''));
    const file = await fetch(url, remote ? { method: 'GET' } : { method: 'GET', headers: getRequestHeaders() });
    if (!file.ok) {
        return null;
    }
    return await uploadBlob(await file.blob(), name);
}

/**
 * Обложка книги: грузим файл один раз, id переиспользуем на всех главах.
 */
async function uploadCover(file, book) {
    const id = await uploadBlob(file, file && file.name);
    if (!id) {
        throw new Error('Notion не принял картинку');
    }
    const settings = getSettings();
    settings.covers = Object.assign({}, settings.covers, { [book]: id });
    persist();
    return id;
}

function bookStore(extra) {
    return createBookStore({
        databaseId: getSettings().bookDb,
        notionRequest,
        richText,
        paragraphBlock,
        headingBlock,
        writeMarker,
        listDatabasePages,
        pageTitle,
        appendBlocks,
        clearPage,
        replaceSnapshot,
        readSnapshot,
        readMarker,
        uploadImage,
        coverId: function (book) { return getSettings().covers[book]; },
        fandomFor: function (book) { return getSettings().fandoms[book]; },
        ...(extra || {}),
    });
}

async function bookSync({ avatar, files }) {
    const settings = getSettings();
    if (!settings.token) {
        throw new Error('сначала укажи Notion token');
    }
    if (!settings.bookDb) {
        throw new Error('выбери базу книги');
    }
    return await syncBook(
        { store: bookStore(), readChat: readBookChat, log: function (message) { setStatus(message, 'muted'); } },
        { character: characterByAvatar(avatar), files, perChapter: Math.max(1, Number(settings.perChapter) || 5) },
    );
}

async function bookLiteralize({ avatar, file, redo = false }) {
    const settings = getSettings();
    if (!settings.token) {
        throw new Error('сначала укажи Notion token');
    }
    if (!settings.bookDb) {
        throw new Error('выбери базу книги');
    }
    // Сравниваем без расширения и лишних пробелов: в списке чатов имя может прийти с .jsonl.
    const openChat = String(getContext().chatId || '').replace(/\.jsonl$/i, '').trim();
    const wanted = String(file || '').replace(/\.jsonl$/i, '').trim();
    if (openChat !== wanted) {
        throw new Error('в Таверне открыт чат «' + (openChat || 'ни одного')
            + '», а в панели выбран «' + (wanted || 'ничего') + '» — открой нужный чат и повтори');
    }

    return await literalizeBook(
        {
            store: bookStore(),
            generate: bookGenerate,
            log: function (message) { setStatus(message, 'muted'); },
            progress: function (text) { setProgress(text); },
        },
        { book: bookKey(characterByAvatar(avatar), file), style: settings.style, redo },
    );
}

async function bookEquip({ avatar, file }) {
    const settings = getSettings();
    if (!settings.token) {
        throw new Error('сначала укажи Notion token');
    }
    if (!settings.bookDb) {
        throw new Error('выбери базу книги');
    }
    const character = characterByAvatar(avatar);
    // Чат читаем один раз: на 57 главах повторное чтение на каждую — это 57 запросов.
    const all = await readBookChat(character, file);
    const positions = usablePositions(all);
    const result = await bookStore({
        // Главы, нарезанные до поддержки картинок, добирают их по своему диапазону сообщений.
        imagesFor: async function (chapter) {
            const marker = chapter.marker || {};
            const from = Number(marker.from);
            const to = Number(marker.to);
            if (!Number.isFinite(from) || !Number.isFinite(to)) {
                return [];
            }
            return extractChapterImages(all, positions, from, to);
        },
    }).equip(bookKey(character, file));
    if (!result.pictures) {
        result.diagnostic = describeImages(all);
    }
    return result;
}

/* ------------------------------------------------------------------ */
/* База                                                                */
/* ------------------------------------------------------------------ */

/**
 * Досоздаёт недостающие свойства базы (Книга, Глава, Статус, Фандом, Sync),
 * чтобы «Фандом» появился в фильтрах Notion сразу после выбора базы,
 * а не только после первой нарезки.
 */
async function ensureBookSchema() {
    const settings = getSettings();
    if (!settings.token || !settings.bookDb) {
        return false;
    }
    try {
        await bookStore().ensureSchema();
        setStatus('Свойства базы проверены (включая «Фандом») — фильтры в Notion доступны', 'muted');
        return true;
    } catch (err) {
        setStatus('Схема базы: ' + explainNotionError(err.message), 'error');
        return false;
    }
}

let sbRefreshing = false;
let sbCreating = false;

async function refreshDatabaseOptions() {
    const settings = getSettings();
    if (!settings.token) {
        setStatus('Сначала укажи Notion token', 'error');
        return;
    }
    if (sbRefreshing) return;
    sbRefreshing = true;
    setBusy(true);
    try {
        const databases = await listDatabases();
        const select = jQuery('#sb_db').empty();
        jQuery('<option>').val('').text('— база не выбрана —').appendTo(select);
        for (const db of databases) {
            jQuery('<option>').val(db.id).text((db.title || 'без названия') + ' · ' + shortId(db.id)).appendTo(select);
        }
        if (settings.bookDb && !databases.some(db => db.id === settings.bookDb)) {
            jQuery('<option>').val(settings.bookDb).text('недоступна · ' + shortId(settings.bookDb)).appendTo(select);
        }
        select.val(settings.bookDb || '');
        setStatus('Баз видно: ' + databases.length, 'muted');
        if (settings.bookDb) {
            await ensureBookSchema();
        }
    } catch (err) {
        setStatus('Список баз: ' + explainNotionError(err.message), 'error');
    } finally {
        sbRefreshing = false;
        setBusy(false);
    }
}

async function createDatabase() {
    const settings = getSettings();
    if (!settings.token) {
        setStatus('Сначала укажи Notion token', 'error');
        return;
    }
    if (sbCreating) return;
    sbCreating = true;
    setBusy(true);
    try {
        // Из «Copy link» прилетает URL — вытаскиваем из него 32 hex-символа, иначе шлём как есть.
        const hash = String(settings.parentPageId || '').match(/[0-9a-f]{32}/i);
        const pageId = hash ? hash[0] : settings.parentPageId;
        const parent = pageId
            ? { type: 'page_id', page_id: pageId }
            : { type: 'workspace', workspace: true };
        const created = await notionRequest('/databases', {
            method: 'POST',
            body: {
                parent,
                title: [{ type: 'text', text: { content: '✦ Book ✦' } }],
                properties: { Name: { title: {} } },
            },
        });
        settings.bookDb = created.id;
        persist();
        jQuery('#sb_db').val(created.id);
        await refreshDatabaseOptions();
        setStatus('База создана: ' + shortId(created.id), 'ok');
    } catch (err) {
        setStatus('Создать базу: ' + explainNotionError(err.message), 'error');
    } finally {
        sbCreating = false;
        setBusy(false);
    }
}

/* ------------------------------------------------------------------ */
/* Подключение UI                                                      */
/* ------------------------------------------------------------------ */

async function loadVersion() {
    try {
        const res = await fetch(new URL('./manifest.json', import.meta.url));
        EXT_VERSION = (await res.json()).version || EXT_VERSION;
    } catch {
        /* манифест недоступен — остаётся версия из сборки */
    }
    jQuery('#sb_version').text('v' + EXT_VERSION);
    jQuery('#sb_version_dialog').text('v' + EXT_VERSION);
}

const SB_MOTION_REDUCED = () => {
    try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
};

function setSbTab(name, animate = true) {
    const dialog = document.getElementById('sb_settings_dialog');
    if (!dialog) return;
    const tabs = Array.from(dialog.querySelectorAll('[data-sb-tab]'));
    const prev = dialog.querySelector('.sb-tab.on')?.dataset.sbTab || 'connect';
    tabs.forEach((b) => {
        const on = b.dataset.sbTab === name;
        b.classList.toggle('on', on);
        b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    const oldPane = dialog.querySelector(`[data-sb-pane="${prev}"]`);
    const newPane = dialog.querySelector(`[data-sb-pane="${name}"]`);
    dialog.querySelectorAll('[data-sb-pane]').forEach((pane) => {
        if (pane !== oldPane && pane !== newPane) pane.hidden = true;
    });
    if (!newPane) return;
    const canAnimate = animate && prev !== name && oldPane && !oldPane.hidden && dialog.open
        && !SB_MOTION_REDUCED() && typeof newPane.animate === 'function';
    if (!canAnimate) {
        if (oldPane) oldPane.hidden = true;
        newPane.hidden = false;
        return;
    }
    const order = tabs.map((b) => b.dataset.sbTab);
    const dir = order.indexOf(name) >= order.indexOf(prev) ? 1 : -1;
    const body = dialog.querySelector('.sb-dialog-body');
    if (body) body.scrollTop = 0;
    oldPane.hidden = false;
    newPane.hidden = false;
    // старая вкладка выходит из потока, чтобы новая не прыгала вниз на время слайда
    oldPane.style.position = 'absolute';
    oldPane.style.left = '16px';
    oldPane.style.right = '16px';
    oldPane.style.top = '14px';
    oldPane.style.pointerEvents = 'none';
    const dist = 26;
    const out = oldPane.animate(
        [{ opacity: 1, transform: 'translateX(0)' }, { opacity: 0, transform: `translateX(${-dir * dist}px)` }],
        { duration: 150, easing: 'ease-in', fill: 'forwards' },
    );
    const inn = newPane.animate(
        [{ opacity: 0, transform: `translateX(${dir * dist}px)` }, { opacity: 1, transform: 'translateX(0)' }],
        { duration: 280, easing: 'cubic-bezier(.22,1,.36,1)', fill: 'backwards' },
    );
    const token = String((Number(dialog.dataset.sbTabToken) || 0) + 1);
    dialog.dataset.sbTabToken = token;
    const settle = () => {
        if (dialog.dataset.sbTabToken !== token) return;
        oldPane.hidden = true;
        oldPane.style.position = '';
        oldPane.style.left = '';
        oldPane.style.right = '';
        oldPane.style.top = '';
        oldPane.style.pointerEvents = '';
        try { out.cancel(); inn.cancel(); } catch { /* уже отменены */ }
    };
    Promise.allSettled([out.finished, inn.finished]).then(settle, settle);
}

function bindUi() {

    // ---- Окно настроек: компактная карточка в списке + <dialog> с вкладками ----
    const settingsDialog = document.getElementById('sb_settings_dialog');
    // <dialog> уезжает в body: иначе скрытая шторка расширений ST прячет и окно
    if (settingsDialog && settingsDialog.parentElement !== document.body) {
        document.body.appendChild(settingsDialog);
    }
    const openSettings = (tab) => {
        if (!settingsDialog) return;
        if (tab) setSbTab(tab, false);
        if (!settingsDialog.open) {
            if (typeof settingsDialog.showModal === 'function') settingsDialog.showModal();
            else settingsDialog.setAttribute('open', '');
        }
    };
    const closeSettings = () => {
        if (!settingsDialog) return;
        if (typeof settingsDialog.close === 'function' && settingsDialog.open) settingsDialog.close();
        else settingsDialog.removeAttribute('open');
    };
    document.getElementById('sb_open_settings')?.addEventListener('click', () => openSettings());
    document.getElementById('sb_close_settings')?.addEventListener('click', closeSettings);
    settingsDialog?.addEventListener('click', (event) => {
        if (event.target === settingsDialog) {
            closeSettings();
            return;
        }
        const tabBtn = event.target.closest?.('[data-sb-tab]');
        if (tabBtn) setSbTab(tabBtn.dataset.sbTab);
    });

    jQuery('#sb_token')
        .val(getSettings().token)
        .on('input', function () {
            getSettings().token = String(jQuery(this).val() || '').trim();
            persist();
        });

    jQuery('#sb_parent')
        .val(getSettings().parentPageId)
        .on('input', function () {
            getSettings().parentPageId = String(jQuery(this).val() || '').trim();
            persist();
        });

    jQuery('#sb_toggle_token').on('click', function () {
        const field = jQuery('#sb_token');
        const hidden = field.attr('type') === 'password';
        field.attr('type', hidden ? 'text' : 'password');
        jQuery(this).text(hidden ? 'Hide' : 'Show');
    });

    jQuery('#sb_db').on('change', async function () {
        getSettings().bookDb = String(jQuery(this).val() || '');
        persist();
        if (getSettings().bookDb) {
            setBusy(true);
            try {
                await ensureBookSchema();
            } finally {
                setBusy(false);
            }
        }
    });

    jQuery('#sb_refresh').on('click', refreshDatabaseOptions);
    jQuery('#sb_create').on('click', createDatabase);
}

/**
 * Токен и страница-родитель уже введены в lorebook-sync — незачем просить
 * их второй раз. Берём один раз, если у Story Book своих ещё нет.
 */
function importFromMirror() {
    const settings = getSettings();
    if (settings.token) {
        return;
    }
    try {
        const mirror = JSON.parse(localStorage.getItem('lorebook-sync.settings-mirror') || 'null');
        if (mirror && mirror.token) {
            settings.token = mirror.token;
            if (!settings.parentPageId && mirror.parentPageId) {
                settings.parentPageId = mirror.parentPageId;
            }
            persist();
        }
    } catch (err) {
        console.warn('Story Book: mirror import failed', err);
    }
}

jQuery(async function () {
    try {
        const html = await getContext().renderExtensionTemplateAsync(
            'third-party/story-book',
            'panel',
        );
        const holder = Array.from(document.querySelectorAll('#top-settings-holder'))
            .find((h) => h.parentElement === document.body);
        const extBtn = holder && Array.from(holder.children).find((c) => c.id === 'extensions-settings-button');
        const host = (extBtn && extBtn.querySelector('#extensions_settings2')) || document.getElementById('extensions_settings2');
        jQuery(host).append(html);
        importFromMirror();
        bindUi();
        initBookUi({
            status: setStatus,
            progress: setProgress,
            busy: setBusy,
            getSettings,
            persist,
            listCharacters,
            listChats: async function (avatar) {
                const chats = await listCharacterChats(characterByAvatar(avatar));
                return chats.map(chatFileName);
            },
            currentChatId: function () {
                return String(getContext().chatId || '');
            },
            sync: bookSync,
            literalize: bookLiteralize,
            equip: bookEquip,
            uploadCover,
            profiles: async function () {
                return ConnectionManagerRequestService.getSupportedProfiles();
            },
        });
        if (getSettings().token) {
            refreshDatabaseOptions();
        }
        // Открыла другой чат — панель должна догнать сразу, иначе литерализация
        // упирается в проверку «открой этот чат» при визуально верном выборе.
        const ctx = getContext();
        ctx.eventSource.on(ctx.eventTypes.CHAT_CHANGED, function () {
            const now = getContext();
            const avatar = now.characters && now.characters[now.characterId]
                ? now.characters[now.characterId].avatar
                : '';
            const pick = jQuery('#sb_character');
            if (avatar && pick.val() !== avatar && pick.find('option[value="' + avatar + '"]').length) {
                pick.val(avatar);
            }
            pick.trigger('change');
        });
        // Автонарезка: пока идёт игра, не надо помнить про кнопки.
        const autoSeen = new Map();
        let autoTimer = null;
        let autoRunning = false;

        async function autoRun() {
            const settings = getSettings();
            if (!settings.autoSlice || autoRunning) {
                return;
            }
            const now = getContext();
            const chatId = String(now.chatId || '');
            const avatar = now.characters && now.characters[now.characterId]
                ? now.characters[now.characterId].avatar
                : '';
            if (!chatId || !avatar) {
                return;
            }
            const book = bookKey({ avatar }, chatId);
            const count = usablePositions(now.chat || []).length;
            const perChapter = Math.max(1, Number(settings.perChapter) || 5);
            // На каждое сообщение в Notion не ходим: ждём, пока наберётся глава.
            if (!autoSeen.has(book)) {
                autoSeen.set(book, count);
                return;
            }
            if (count - autoSeen.get(book) < perChapter) {
                return;
            }
            autoRunning = true;
            setBusy(true);
            try {
                const result = await bookSync({ avatar, files: [chatId] });
                autoSeen.set(book, count);
                if (result.created) {
                    setStatus('Автонарезка: глав +' + result.created, 'ok');
                }
                if (settings.autoLiterize) {
                    await bookLiteralize({ avatar, file: chatId });
                }
            } catch (err) {
                setStatus('Автонарезка: ' + err.message, 'error');
            } finally {
                autoRunning = false;
                setBusy(false);
                setProgress('');
            }
        }

        ctx.eventSource.on(ctx.eventTypes.MESSAGE_RECEIVED, function () {
            if (autoTimer) {
                clearTimeout(autoTimer);
            }
            autoTimer = setTimeout(function () { void autoRun(); }, 4000);
        });

        // Версию печатаем после чтения манифеста, иначе в логе остаётся старая.
        void loadVersion().then(function () {
            setStatus('Story Book v' + EXT_VERSION + ': готов', 'muted');
            console.log('Story Book: ready v' + EXT_VERSION);
        });
    } catch (err) {
        console.error('Story Book: init failed', err);
    }

    /* ✦ Selena's Hub — необязательная надстройка: без hub.js всё работает как обычно. */
    try {
        await import('./hub.js');
        window.SelenaHub?.register({
            id: 'story-book',
            name: 'Story Book',
            icon: '📖',
            description: 'Книга истории чата в Notion',
        });
    } catch (e) { /* хаб недоступен */ }
});
