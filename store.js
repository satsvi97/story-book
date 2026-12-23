/**
 * Notion-адаптер «Книги». Все хелперы приходят из index.js параметрами,
 * поэтому модуль тестируется в node без браузера и токена.
 */

const BOOK_PROP = 'Книга';
const INDEX_PROP = 'Глава';
const STATUS_PROP = 'Статус';
const FANDOM_PROP = 'Фандом';
const RAW_STATUS = 'сырая';
const DONE_STATUS = 'литерализована';
const PAGE_ICON = '📖';
// Декоративный разделитель: пара строк, чтобы глава дышала.
const divider = '\u2014 \u22c5 \u2726 \u22c5 \u2014';

function plainText(rich) {
    return (rich || []).map(part => part.plain_text ?? part?.text?.content ?? '').join('');
}

function selectName(page, name) {
    const property = page?.properties?.[name];
    return property?.select?.name ?? '';
}

export function createBookStore(deps) {
    const {
        databaseId, notionRequest, richText, paragraphBlock, headingBlock,
        writeMarker, listDatabasePages, pageTitle, appendBlocks, clearPage,
        replaceSnapshot, readSnapshot, readMarker,
    } = deps;

    let ready = false;
    let titleProp = 'Name';

    function imageBlocks(ids) {
        return [
            headingBlock('Иллюстрации'),
            ...ids.map(id => ({ object: 'block', type: 'image', image: { type: 'file_upload', file_upload: { id } } })),
        ];
    }

    async function ensureSchema() {
        if (ready) {
            return;
        }
        const db = await notionRequest('/databases/' + databaseId);
        const properties = db.properties || {};
        titleProp = Object.keys(properties).find(name => properties[name].type === 'title') || 'Name';
        const missing = {};
        if (!properties[titleProp]) {
            missing[titleProp] = { title: {} };
        }
        if (!properties[BOOK_PROP]) {
            missing[BOOK_PROP] = { select: {} };
        }
        if (!properties[INDEX_PROP]) {
            missing[INDEX_PROP] = { number: {} };
        }
        if (!properties[STATUS_PROP]) {
            missing[STATUS_PROP] = { select: {} };
        }
        if (!properties.Sync) {
            missing.Sync = { rich_text: {} };
        }
        if (!properties[FANDOM_PROP]) {
            missing[FANDOM_PROP] = { select: {} };
        }
        if (Object.keys(missing).length) {
            await notionRequest('/databases/' + databaseId, { method: 'PATCH', body: { properties: missing } });
        }
        ready = true;
    }

    async function listChapters(book, options = {}) {
        await ensureSchema();
        const pages = await listDatabasePages(databaseId);
        const chapters = [];
        for (const page of pages) {
            if (selectName(page, BOOK_PROP) !== book) {
                continue;
            }
            const marker = readMarker ? (readMarker(page) || {}) : {};
            const chapter = {
                id: page.id,
                index: page?.properties?.[INDEX_PROP]?.number ?? 0,
                title: pageTitle(page),
                status: selectName(page, STATUS_PROP) || RAW_STATUS,
                fandom: selectName(page, FANDOM_PROP) || '',
                to: Number(marker.to) || 0,
                marker,
            };
            if (options.withRaw) {
                const snapshot = readSnapshot ? await readSnapshot(page.id) : null;
                chapter.raw = snapshot?.raw ?? '';
            }
            chapters.push(chapter);
        }
        return chapters.sort((a, b) => a.index - b.index);
    }

    // Вкладка-история: отдельный view на каждую книгу, чтобы главы разных
    // чатов не смешивались в одном списке. Views требуют более новую версию API.
    const VIEWS_VERSION = '2026-03-11';

    async function ensureView(book) {
        const name = String(book).split(' / ').pop().slice(0, 100);
        if (!name) {
            return null;
        }
        const headers = { 'Notion-Version': VIEWS_VERSION };
        // Список отдаёт только id — имя и data_source_id приходится дочитывать.
        const list = await notionRequest('/views?database_id=' + databaseId, { headers });
        const views = [];
        for (const item of (list.results || [])) {
            views.push(await notionRequest('/views/' + item.id, { headers }));
        }
        if (views.some(view => view.name === name)) {
            return null;
        }
        const dataSourceId = (views[0] || {}).data_source_id;
        if (!dataSourceId) {
            return null;
        }
        return notionRequest('/views', {
            method: 'POST',
            headers,
            body: {
                database_id: databaseId,
                data_source_id: dataSourceId,
                name,
                type: 'table',
                filter: { property: BOOK_PROP, select: { equals: book } },
                sorts: [{ property: INDEX_PROP, direction: 'ascending' }],
            },
        });
    }

    async function createChapter(book, index, raw, marker, images = []) {
        await ensureSchema();
        if (index === 1) {
            try {
                await ensureView(book);
            } catch (err) {
                // Вкладка — украшение; без неё глава всё равно нужна.
            }
        }
        const cover = deps.coverId ? String(deps.coverId(book) || '') : '';
        const fandom = deps.fandomFor ? String(deps.fandomFor(book) || '') : '';
        const created = await notionRequest('/pages', {
            method: 'POST',
            body: {
                parent: { database_id: databaseId },
                icon: { type: 'emoji', emoji: PAGE_ICON },
                ...(cover ? { cover: { type: 'file_upload', file_upload: { id: cover } } } : {}),
                properties: {
                    [titleProp]: { title: [{ type: 'text', text: { content: '| ' + String(index).padStart(2, '0') + ' |' } }] },
                    [BOOK_PROP]: { select: { name: book.slice(0, 100) } },
                    [INDEX_PROP]: { number: index },
                    [STATUS_PROP]: { select: { name: RAW_STATUS } },
                    ...(fandom ? { [FANDOM_PROP]: { select: { name: fandom.slice(0, 100) } } } : {}),
                },
            },
        });
        await appendBlocks(created.id, [paragraphBlock(divider), paragraphBlock(raw)]);
        const uploaded = [];
        for (const image of images) {
            if (!deps.uploadImage) {
                break;
            }
            try {
                const id = await deps.uploadImage(image.path, image.name);
                if (id) {
                    uploaded.push(id);
                }
            } catch (err) {
                // Без картинки глава всё равно нужна.
                console.warn('story-book: картинка не загрузилась', image.path, err);
            }
        }
        if (uploaded.length) {
            await appendBlocks(created.id, imageBlocks(uploaded));
        }
        await replaceSnapshot(created.id, 'chapter', { raw, images: uploaded });
        await writeMarker(created.id, marker);
        return { id: created.id };
    }

    async function writeLiterary(id, { title, prose, raw, marker, book }) {
        const snapshot = await readSnapshot(id);
        const images = (snapshot && snapshot.images) || [];
        const cover = deps.coverId && book ? String(deps.coverId(book) || '') : '';
        const fandom = deps.fandomFor && book ? String(deps.fandomFor(book) || '') : '';
        await clearPage(id);
        const blocks = [paragraphBlock(divider)];
        blocks.push(...prose.split(/\n\s*\n/).filter(Boolean).map(text => paragraphBlock(text)));
        if (images.length) {
            blocks.push(...imageBlocks(images));
        }
        blocks.push(headingBlock('Оригинал переписки'));
        blocks.push(paragraphBlock(raw, true));
        await notionRequest('/pages/' + id, {
            method: 'PATCH',
            body: {
                icon: { type: 'emoji', emoji: PAGE_ICON },
                ...(cover ? { cover: { type: 'file_upload', file_upload: { id: cover } } } : {}),
                properties: {
                    [titleProp]: { title: richText(title) },
                    [STATUS_PROP]: { select: { name: DONE_STATUS } },
                    ...(fandom ? { [FANDOM_PROP]: { select: { name: fandom.slice(0, 100) } } } : {}),
                },
            },
        });
        await appendBlocks(id, blocks);
        await replaceSnapshot(id, 'chapter', { raw, images });
        await writeMarker(id, marker);
    }

    /**
     * Одеть уже созданные главы: иконка, обложка и добор иллюстраций.
     * Картинки досылаем только тем главам, где их ещё нет: главы, нарезанные
     * до поддержки картинок, иначе так и остались бы без иллюстраций.
     */
    async function equip(book) {
        const cover = deps.coverId ? String(deps.coverId(book) || '') : '';
        const fandom = deps.fandomFor ? String(deps.fandomFor(book) || '') : '';
        const chapters = await listChapters(book);
        let done = 0;
        let pictures = 0;
        for (const chapter of chapters) {
            await notionRequest('/pages/' + chapter.id, {
                method: 'PATCH',
                body: {
                    icon: { type: 'emoji', emoji: PAGE_ICON },
                    ...(cover ? { cover: { type: 'file_upload', file_upload: { id: cover } } } : {}),
                    ...(fandom ? { properties: { [FANDOM_PROP]: { select: { name: fandom.slice(0, 100) } } } } : {}),
                },
            });
            if (deps.imagesFor && deps.uploadImage && readSnapshot && replaceSnapshot) {
                const snapshot = await readSnapshot(chapter.id);
                const have = (snapshot && snapshot.images) || [];
                if (!have.length) {
                    const uploaded = [];
                    for (const image of await deps.imagesFor(chapter)) {
                        try {
                            const id = await deps.uploadImage(image.path, image.name);
                            if (id) {
                                uploaded.push(id);
                            }
                        } catch (err) {
                            console.warn('story-book: картинка не загрузилась', image.path, err);
                        }
                    }
                    if (uploaded.length) {
                        await appendBlocks(chapter.id, imageBlocks(uploaded));
                        await replaceSnapshot(chapter.id, 'chapter', { raw: (snapshot && snapshot.raw) || '', images: uploaded });
                        pictures += uploaded.length;
                    }
                }
            }
            done++;
        }
        return { done, pictures };
    }

    return { ensureSchema, listChapters, createChapter, writeLiterary, equip };
}
