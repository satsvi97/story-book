/**
 * Чистая логика «Книги»: нарезка чата на главы, промпт литерализации, разбор ответа.
 * Без импортов SillyTavern — зависимости приходят через hooks, поэтому файл тестируется в node.
 */

export const DEFAULT_STYLE = 'Русский язык, третье лицо, прошедшее время. Сохрани все события, детали и реплики. Без списков, без заголовков, абзацы через пустую строку, без комментариев от себя.';

export function bookKey(character, file) {
    return `${character?.avatar ?? ''} / ${file}`;
}

export function usableMessages(list) {
    return usablePositions(list).map(index => list[index]);
}

// Индексы «настоящих» сообщений в полном чате: картинки часто лежат в служебных
// сообщениях между ними, и при нарезке по отфильтрованному списку они бы терялись.
export function usablePositions(list) {
    const positions = [];
    (list || []).forEach((m, index) => {
        if (m && !m.is_system && typeof m.mes === 'string' && m.mes.trim()) {
            positions.push(index);
        }
    });
    return positions;
}

/**
 * Чистит сообщение от служебной разметки: CSS-блоки цехом, остальные теги —
 * без содержимого, плюс HTML-сущности. Красивые «шапки» сообщений в книге не нужны.
 */
export function cleanForBook(text) {
    return String(text ?? '')
        .replace(/<(style|script|weather)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
        .replace(/\[IMG:[^\]]*\]/g, '')
        .replace(/<\/?(div|p|br|li|ul|ol|h[1-6]|tr|td|blockquote|hr)\b[^>]*>/gi, '\n')
        .replace(/<[^>]*>/g, '')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;/g, "'")
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&amp;/gi, '&')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

export function renderRawLog(messages) {
    return messages
        .map(m => `${m.name || (m.is_user ? 'User' : 'Character')}: ${cleanForBook(m.mes)}`)
        .filter(line => !line.endsWith(': ')) // сообщение было из одних тегов
        .join('\n\n');
}

/**
 * Картинки, которые Таверна уже нарисовала к этим сообщениям. Два места:
 * маркер `[IMG:✓:/user/images/<персонаж>/<файл>]` в тексте (неудавшиеся не берём)
 * и `extra.image` — так их хранит встроенный генератор Таверны.
 */
export function extractImages(messages) {
    const found = [];
    const add = (value) => {
        const path = String(value || '').trim();
        if (path && !found.some(item => item.path === path)) {
            found.push({ path, name: path.split('/').pop() });
        }
    };
    for (const m of messages || []) {
        const text = String((m && m.mes) || '');
        for (const match of text.matchAll(/\[IMG:([^:\]]*):([^\]]+)\]/g)) {
            if (match[1].trim() === '✓') {
                add(match[2]);
            }
        }
        // Картинку могли вставить в текст тегом или markdown-ссылкой.
        for (const match of text.matchAll(/<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)) {
            add(match[1]);
        }
        for (const match of text.matchAll(/!\[[^\]]*\]\(\s*([^)\s]+)\s*\)/g)) {
            add(match[1]);
        }
        // Встроенный генератор Таверны: текущая картинка, иначе первая из свайпов.
        add(m?.extra?.image);
        if (!m?.extra?.image && Array.isArray(m?.extra?.image_swipes)) {
            add(m.extra.image_swipes[0]);
        }
    }
    return found;
}

/**
 * Что вообще есть в чате по картинкам. Нужно, когда «картинок 0»: без этой
 * строки не понять, картинок правда нет или они лежат в незнакомом поле.
 */
export function describeImages(messages) {
    const list = messages || [];
    let inExtra = 0;
    let inSwipes = 0;
    let inHtml = 0;
    let inMarkdown = 0;
    const keys = new Set();
    for (const m of list) {
        if (m?.extra?.image) inExtra++;
        if (Array.isArray(m?.extra?.image_swipes) && m.extra.image_swipes.length) inSwipes++;
        const text = String((m && m.mes) || '');
        if (/<img\b/i.test(text)) inHtml++;
        if (/!\[[^\]]*\]\([^)]+\)/.test(text)) inMarkdown++;
        if (m?.extra) Object.keys(m.extra).forEach(key => keys.add(key));
    }
    return 'сообщений ' + list.length + ', extra.image ' + inExtra + ', свайпов ' + inSwipes
        + ', тегов img ' + inHtml + ', markdown-ссылок ' + inMarkdown
        + ', поля extra: ' + (Array.from(keys).join(',') || 'нет');
}

/**
 * Картинки одной главы. Границы `from`/`to` — индексы в отфильтрованном списке,
 * поэтому диапазон берём из полного чата: служебные сообщения с картинками
 * внутри главы тоже наши.
 */
export function extractChapterImages(all, positions, from, to) {
    const list = all || [];
    const start = from > 0 ? (positions[from] ?? list.length) : 0;
    const end = positions[to] ?? list.length;
    return extractImages(list.slice(start, end));
}

export function planChapterSlices(messages, perChapter, consumed) {
    const size = Math.max(1, Math.floor(perChapter) || 1);
    const start = Math.max(0, Math.floor(consumed) || 0);
    const slices = [];
    for (let from = start; from + size <= messages.length; from += size) {
        slices.push({ from, to: from + size });
    }
    return slices;
}

export function buildLiteraryPrompt(raw, style) {
    return [
        'Ты — редактор, который переписывает лог ролевой игры в главу художественной книги.',
        style || DEFAULT_STYLE,
        '',
        'Первой строкой ответа дай короткое название главы в формате: НАЗВАНИЕ: …',
        'Дальше — только текст главы, без пояснений.',
        '',
        'Лог переписки:',
        cleanForBook(raw),
    ].join('\n');
}

export function parseLiteraryAnswer(text) {
    const source = String(text || '').replace(/^```[a-z]*\n|```$/g, '').trim();
    const match = source.match(/^НАЗВАНИЕ:\s*(.*)$/im);
    if (match) {
        return { title: match[1].trim(), prose: source.slice(match.index + match[0].length).trim() };
    }
    const prose = source.replace(/^(вот|конечно|разумеется)[^\n]*\n+/i, '').trim();
    return { title: '', prose };
}

// Ролевые модели вместо главы часто продолжают сцену репликами. Заголовка в
// таком ответе нет, поэтому без него проверяем, что это вообще проза.
const DIALOGUE_LINE = /^[\p{L}][\p{L}\p{N} _.()-]{0,30}:\s/u;

export function looksLikeProse(text) {
    const lines = String(text || '').trim().split(/\n+/).map(l => l.trim()).filter(Boolean);
    if (!lines.length || lines.join(' ').length < 300) return false;
    const dialogue = lines.filter(l => DIALOGUE_LINE.test(l)).length;
    return dialogue < Math.max(2, lines.length / 2);
}

// Notion отвечает по-английски и без подсказок; новичок на этих трёх ошибках и застревает.
const NOTION_HINTS = [
    [/token is invalid|unauthorized|invalid_token/i,
        'Notion не принял токен. Скопируй Integration Secret целиком: notion.so/my-integrations → твоя интеграция → Internal Integration Secret, затем нажми ⟳'],
    [/could not find|not found|404/i,
        'Интеграция не видит эту страницу или базу. Открой её в Notion → ••• → Connections → подключи интеграцию'],
    [/does not have access|insufficient|forbidden|403/i,
        'У интеграции нет прав на эту базу. Открой базу в Notion → ••• → Connections → подключи интеграцию'],
];

export function explainNotionError(message) {
    const text = String(message || '');
    for (const [pattern, hint] of NOTION_HINTS) {
        if (pattern.test(text)) return hint + ' (' + text + ')';
    }
    return text;
}

export function chapterTitle(index, name) {
    const number = String(index).padStart(2, '0');
    return name ? `| ${number} | ${name}` : `| ${number} |`;
}

export async function syncBook(hooks, { character, files, perChapter }) {
    const { store, readChat, log } = hooks;
    await store.ensureSchema();
    let created = 0;
    let skipped = 0;
    let pictures = 0;
    for (const file of files) {
        try {
            const all = await readChat(character, file);
            const messages = usableMessages(all);
            const positions = usablePositions(all);
            const book = bookKey(character, file);
            const existing = await store.listChapters(book);
            // Курсор и номер главы живут в Notion: настройки тут не источник правды.
            const consumed = existing.reduce((max, ch) => Math.max(max, Number(ch.to) || 0), 0);
            let index = existing.reduce((max, ch) => Math.max(max, Number(ch.index) || 0), 0);
            const slices = planChapterSlices(messages, perChapter, consumed);
            for (const slice of slices) {
                index++;
                const chunk = messages.slice(slice.from, slice.to);
                const images = extractChapterImages(all, positions, slice.from, slice.to);
                try {
                    await store.createChapter(book, index, renderRawLog(chunk), {
                        kind: 'chapter',
                        index,
                        from: slice.from,
                        to: slice.to,
                    }, images);
                    created++;
                    pictures += images.length;
                } catch (err) {
                    // Дальше идти нельзя: пропуск сдвинул бы нумерацию и курсор.
                    log?.('error: глава ' + index + ': ' + err.message);
                    throw new Error('нарезка остановилась на главе ' + index + ': ' + err.message);
                }
            }
            if (!slices.length) {
                skipped++;
                // Хвост короче главы — это норма, а не ошибка: не путать с «чат ещё не нарезан».
                const tail = messages.length - consumed;
                log?.(consumed > 0 && tail > 0
                    ? file + ': всё нарезано, остался хвост ' + tail + ' сообщ. (на главу нужно ' + perChapter + ')'
                    : file + ': нечего нарезать — сообщений ' + messages.length + ', на главу нужно ' + perChapter);
            } else {
                // Без этой строки непонятно, нашлись картинки или их правда нет.
                log?.(file + ': глав +' + slices.length + ', картинок ' + pictures);
            }
        } catch (err) {
            skipped++;
            log?.('error: ' + file + ': ' + err.message);
        }
    }
    return { created, skipped, pictures, total: files.length };
}

export async function literalizeBook(hooks, { book, style, redo = false }) {
    const { store, generate, log, progress } = hooks;
    // redo = переписать заново уже готовые главы новым стилем.
    const chapters = (await store.listChapters(book, { withRaw: true }))
        .filter(ch => redo ? Boolean(ch.raw) : ch.status === 'сырая');
    let done = 0;
    let failed = 0;
    // Двадцать семь глав по минуте на модель — это полчаса тишины без строчки в логе.
    if (chapters.length) progress?.('Глав в очереди: ' + chapters.length);
    for (const [i, ch] of chapters.entries()) {
        progress?.('Глава ' + (i + 1) + ' из ' + chapters.length + ': жду модель');
        try {
            const parsed = parseLiteraryAnswer(await generate(buildLiteraryPrompt(ch.raw, style || DEFAULT_STYLE)));
            if (!parsed.prose) throw new Error('пустой ответ модели');
            // Без заголовка ответ мог быть просто продолжением сцены — так делают
            // ролевые модели. Такую главу не сохраняем, иначе в книге окажется диалог.
            if (!parsed.title && !looksLikeProse(parsed.prose)) {
                throw new Error('ответ модели не похож на главу — похоже, продолжила сцену');
            }
            // Оборванный текст видно только по последнему символу: модель упёрлась в лимит токенов.
            // Такую главу не сохраняем: лучше сырая, чем оборванная на полуслове. Повтор — после
            // уменьшения размера главы.
            if (!/[.!?…»"”*—\-\s]$/.test(parsed.prose)) {
            if (!/[.!?…»"”*—\-\s]$/.test(parsed.prose)) {
                const tail = parsed.prose.trim().slice(-60).replace(/\s+/g, ' ');
                throw new Error('ответ модели оборван по лимиту токенов — глава не сохранена, уменьши «Сообщений в главе» и повтори'
                    + ' [' + parsed.prose.length + ' симв., конец: «' + tail + '»]');
            }
            }
            await store.writeLiterary(ch.id, {
                title: chapterTitle(ch.index, parsed.title),
                prose: parsed.prose,
                raw: ch.raw,
                marker: { ...ch.marker, kind: 'chapter', index: ch.index },
                book,
            });
            done++;
            log?.('глава ' + ch.index + ': переписана (' + (i + 1) + ' из ' + chapters.length + ')');
        } catch (err) {
            failed++;
            log?.('error: глава ' + ch.index + ': ' + err.message);
        }
    }
    return { done, failed, total: chapters.length };
}
