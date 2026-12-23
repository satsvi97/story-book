/**
 * Node smoke tests for the book modules (slicing, prose, sync).
 * Run: node book/test.mjs
 */

import { bookKey, usableMessages, usablePositions, renderRawLog, planChapterSlices, parseLiteraryAnswer, looksLikeProse, chapterTitle, cleanForBook, extractImages, extractChapterImages, describeImages, explainNotionError } from './book.js';
import { syncBook, literalizeBook } from './book.js';
import { createBookStore } from './store.js';

let failures = 0;
function check(name, condition, extra) {
    if (condition) {
        console.log('ok   ' + name);
    } else {
        failures++;
        console.log('FAIL ' + name + (extra ? ' :: ' + extra : ''));
    }
}

check('bookKey: avatar + file', bookKey({ avatar: 'Luna.png' }, 'chat 1') === 'Luna.png / chat 1');

const raw = [
    { name: 'Selena', is_user: true, mes: 'Привет.' },
    { name: 'Luna', mes: '  ' },
    { name: 'Luna', mes: 'Мур.' },
    { is_system: true, mes: 'system note' },
    { name: 'Luna', mes: null },
];
const usable = usableMessages(raw);
check('usableMessages: drops empty/system', usable.length === 2, usable.length);
check('renderRawLog: names kept', renderRawLog(usable) === 'Selena: Привет.\n\nLuna: Мур.');

const styled = [{ name: 'Luna', mes: '<style>.a{color:red}</style><div style="x">Привет</div><p>и&nbsp;пока</p>', is_user: false }];
check('cleanForBook: tags gone, text kept', renderRawLog(styled) === 'Luna: Привет\n\nи пока', JSON.stringify(renderRawLog(styled)));
const onlyTags = [{ name: 'Luna', mes: '<style>.a{}</style>', is_user: false }];
check('cleanForBook: tag-only message dropped', renderRawLog(onlyTags) === '', JSON.stringify(renderRawLog(onlyTags)));

const many = Array.from({ length: 7 }, (_, i) => ({ name: 'Luna', mes: 'm' + i }));
check('planChapterSlices: full chapters only', JSON.stringify(planChapterSlices(many, 3, 0)) === '[{"from":0,"to":3},{"from":3,"to":6}]');
check('planChapterSlices: resumes at consumed', JSON.stringify(planChapterSlices(many, 3, 3)) === '[{"from":3,"to":6}]');
check('planChapterSlices: no partial chapter', JSON.stringify(planChapterSlices(many, 3, 6)) === '[]');
check('planChapterSlices: consumed past end', JSON.stringify(planChapterSlices(many, 3, 99)) === '[]');

const answer = 'Вот глава:\nНАЗВАНИЕ: Тихий вечер\n\nОна вошла. Он поднял взгляд.';
const parsed = parseLiteraryAnswer(answer);
check('parseLiteraryAnswer: title', parsed.title === 'Тихий вечер', parsed.title);
check('parseLiteraryAnswer: preamble dropped', parsed.prose === 'Она вошла. Он поднял взгляд.', parsed.prose);
check('parseLiteraryAnswer: no title line', parseLiteraryAnswer('Просто текст.').title === '');

const prose300 = 'Она вошла в комнату, и свет свечей дрогнул. '.repeat(8);
check('looksLikeProse: prose accepted', looksLikeProse(prose300) === true);
check('looksLikeProse: too short rejected', looksLikeProse('Она вошла. Он поднял взгляд.') === false);
check('looksLikeProse: dialogue rejected',
    looksLikeProse(['Kian: Спал как ребёнок. А теперь чай, иди сюда, садись рядом.',
        'Селена: Тогда наливай, только не ошпарься, ты вечно спешишь.',
        'Kian: Уже наливаю, не торопись, у нас весь вечер впереди.',
        'Селена: Весь вечер — это громко сказано, у меня дела. К тому же рано темнеет.',
        'Kian: Дела подождут. Ты вчера то же самое говорила, а потом уснула здесь.'].join('\n')) === false);
check('chapterTitle: with and without name', chapterTitle(3, 'Тихий вечер') === '| 03 | Тихий вечер'
    && chapterTitle(13, '') === '| 13 |');
check('explainNotionError: bad token explained',
    /токен/.test(explainNotionError('API token is invalid.')));
check('explainNotionError: missing page explained',
    /Connections/.test(explainNotionError('Could not find page with ID: 1')));
check('explainNotionError: unknown message kept as is',
    explainNotionError('Notion HTTP 400') === 'Notion HTTP 400');

// ---- syncBook -------------------------------------------------------------
function fakeStore() {
    const pages = [];
    return {
        pages,
        async ensureSchema() {},
        async listChapters(book) { return pages.filter(p => p.book === book); },
        async createChapter(book, index, raw, marker) {
            const page = { id: 'p' + pages.length, book, index, raw, marker, status: 'сырая', to: marker.to };
            pages.push(page);
            return { id: page.id };
        },
        async writeLiterary(id, data) { Object.assign(pages.find(p => p.id === id), data, { status: 'done' }); },
    };
}

const chat = Array.from({ length: 7 }, (_, i) => ({ name: 'Luna', mes: 'm' + i }));
const hooks = { store: fakeStore(), readChat: async () => chat, log: () => {} };
const character = { avatar: 'Luna.png' };
const first = await syncBook(hooks, { character, files: ['a'], perChapter: 3 });
check('syncBook: two full chapters', first.created === 2, first.created);
check('syncBook: chapter numbers', hooks.store.pages.map(p => p.index).join(',') === '1,2');
check('syncBook: raw keeps names', hooks.store.pages[0].raw.startsWith('Luna: m0'), hooks.store.pages[0].raw);

const again = await syncBook(hooks, { character, files: ['a'], perChapter: 3 });
check('syncBook: no duplicates on rerun', again.created === 0 && hooks.store.pages.length === 2, again.created);

chat.push({ name: 'Luna', mes: 'm7' }, { name: 'Luna', mes: 'm8' });
const third = await syncBook(hooks, { character, files: ['a'], perChapter: 3 });
check('syncBook: continues after rerun', third.created === 1 && hooks.store.pages[2].index === 3, third.created);

chat.length = 2; // сообщения удалили задним числом
const afterDelete = await syncBook(hooks, { character, files: ['a'], perChapter: 3 });
check('syncBook: deleted messages safe', afterDelete.created === 0 && hooks.store.pages.length === 3);

const empty = { store: fakeStore(), readChat: async () => [], log: () => {} };
const none = await syncBook(empty, { character, files: ['b'], perChapter: 3 });
check('syncBook: empty chat creates nothing', none.created === 0 && empty.store.pages.length === 0);

const short = { store: fakeStore(), readChat: async () => chat.slice(0, 2), log: (m) => { short.said = m; }, said: '' };
const shortRun = await syncBook(short, { character, files: ['c'], perChapter: 3 });
check('syncBook: short chat creates no page', shortRun.created === 0 && short.store.pages.length === 0);
check('syncBook: short chat says why', /нечего нарезать/.test(short.said), short.said);

// Всё нарезано, но остался хвост короче главы — это не «нечего нарезать».
const tailStore = fakeStore();
await tailStore.createChapter('Luna.png / a', 1, 'raw', { kind: 'chapter', index: 1, to: 2 });
const tail = { store: tailStore, readChat: async () => [0, 1, 2, 3].map(i => ({ name: 'Luna', mes: 'm' + i })), log: (m) => { tail.said = m; }, said: '' };
const tailRun = await syncBook(tail, { character, files: ['a'], perChapter: 3 });
check('syncBook: short tail says tail',
    tailRun.created === 0 && tailRun.skipped === 1 && /остался хвост 2/.test(tail.said), tail.said);

// Картинки считаются при нарезке: иначе непонятно, нашлись они или их правда нет.
const picChat = [
    { name: 'Luna', mes: 'm0', extra: { image: '/user/images/Luna/p1.jpg' } },
    { name: 'Luna', mes: 'm1' },
    { name: 'Luna', mes: 'm2' },
];
const picRun = { store: fakeStore(), readChat: async () => picChat, log: () => {} };
const picSync = await syncBook(picRun, { character, files: ['p'], perChapter: 3 });
check('syncBook: counts images', picSync.pictures === 1 && picSync.created === 1, JSON.stringify(picSync));

// Картинка лежит в служебном сообщении внутри главы — нарезка не должна её терять.
const sysChat = [
    { name: 'Luna', mes: 'm0' },
    { name: 'Luna', mes: 'кадр', is_system: true, extra: { image: '/user/images/Luna/s1.jpg' } },
    { name: 'Luna', mes: 'm1' },
    { name: 'Luna', mes: 'm2' },
    { name: 'Luna', mes: 'm3' },
    { name: 'Luna', mes: 'm4' },
];
const sysPositions = usablePositions(sysChat);
check('usablePositions: system image skipped from slices', sysPositions.length === 5 && sysPositions[1] === 2, JSON.stringify(sysPositions));
const sysImages = extractChapterImages(sysChat, sysPositions, 0, 5);
check('extractChapterImages: system message image found', sysImages.length === 1 && sysImages[0].name === 's1.jpg', JSON.stringify(sysImages));
check('extractChapterImages: next chapter does not repeat it', extractChapterImages(sysChat, sysPositions, 5, 6).length === 0);
const sysRun = { store: fakeStore(), readChat: async () => sysChat, log: () => {} };
const sysSync = await syncBook(sysRun, { character, files: ['s'], perChapter: 5 });
check('syncBook: image inside system message counted', sysSync.pictures === 1, JSON.stringify(sysSync));

// ---- literalizeBook -------------------------------------------------------
const store = fakeStore();
await store.createChapter('Luna.png / a', 1, 'Luna: m0\n\nSelena: m1', { kind: 'chapter', to: 2 });
await store.createChapter('Luna.png / a', 2, 'Luna: m2', { kind: 'chapter', to: 3 });
const gen = { calls: 0 };
const lhooks = {
    store,
    log: () => {},
    generate: async (prompt) => {
        gen.calls++;
        check('literalizeBook: raw goes into prompt', gen.calls > 1 || prompt.includes('Luna: m0'));
        return 'НАЗВАНИЕ: Первая ночь\n\nОна вошла в комнату.';
    },
};
const lit = await literalizeBook(lhooks, { book: 'Luna.png / a', style: 'третье лицо' });
check('literalizeBook: both chapters', lit.done === 2 && gen.calls === 2);
check('literalizeBook: title set', store.pages[0].title === '| 01 | Первая ночь', store.pages[0].title);
check('literalizeBook: prose set', store.pages[0].prose === 'Она вошла в комнату.');
check('literalizeBook: raw kept', store.pages[0].raw === 'Luna: m0\n\nSelena: m1');

const rerun = await literalizeBook(lhooks, { book: 'Luna.png / a', style: 'третье лицо' });
check('literalizeBook: already done untouched', rerun.done === 0 && gen.calls === 2);

const redo = await literalizeBook(lhooks, { book: 'Luna.png / a', style: 'от первого лица', redo: true });
check('literalizeBook: redo rewrites finished chapters', redo.done === 2 && gen.calls === 4, redo.done);

const badStore = fakeStore();
await badStore.createChapter('X / b', 1, 'raw', { kind: 'chapter', to: 1 });
const failing = await literalizeBook({
    store: badStore,
    log: () => {},
    generate: async () => { throw new Error('model down'); },
}, { book: 'X / b', style: '' });
check('literalizeBook: failure keeps chapter raw', failing.failed === 1 && badStore.pages[0].status === 'сырая');

const emptyStore = fakeStore();
await emptyStore.createChapter('Y / c', 1, 'raw', { kind: 'chapter', to: 1 });
const blank = await literalizeBook({
    store: emptyStore,
    log: () => {},
    generate: async () => '   ',
}, { book: 'Y / c', style: '' });
check('literalizeBook: empty answer stays raw', blank.failed === 1 && emptyStore.pages[0].status === 'сырая');

const proseStore = fakeStore();
await proseStore.createChapter('G / d', 1, 'raw', { kind: 'chapter', to: 1 });
const sceneChat = await literalizeBook({
    store: proseStore,
    log: () => {},
    generate: async () => 'Kian: Спал как ребёнок. А теперь чай, иди сюда, садись рядом.\nСелена: Тогда наливай, только не ошпарься.',
}, { book: 'G / d', style: '' });
check('literalizeBook: scene continuation stays raw', sceneChat.failed === 1 && proseStore.pages[0].status === 'сырая');

const plainStore = fakeStore();
await plainStore.createChapter('P / e', 1, 'raw', { kind: 'chapter', to: 1 });
const plainLong = await literalizeBook({
    store: plainStore,
    log: () => {},
    generate: async () => prose300,
}, { book: 'P / e', style: '' });
check('literalizeBook: prose without title accepted', plainLong.done === 1 && plainStore.pages[0].status === 'done');

const cutStore = fakeStore();
await cutStore.createChapter('C / f', 1, 'raw', { kind: 'chapter', to: 1 });
const cutSaid = [];
const cut = await literalizeBook({
    store: cutStore,
    log: (m) => cutSaid.push(m),
    generate: async () => 'НАЗВАНИЕ: Дверь\n' + prose300.slice(0, 320),
}, { book: 'C / f', style: '' });
check('literalizeBook: cut answer stays raw',
    cut.failed === 1 && cutStore.pages[0].status === 'сырая' && cutSaid.some(m => /оборван/.test(m)),
    cutSaid.join(' | '));

// ---- createBookStore ------------------------------------------------------
const journal = [];
const fakeRequest = async (path, opts) => {
    journal.push({ path, opts });
    if (path.startsWith('/databases/') && !path.endsWith('/query')) {
        return { properties: { Name: { type: 'title', title: {} }, Sync: { type: 'rich_text', rich_text: {} } } };
    }
    if (path.endsWith('/query')) return { results: [], has_more: false };
    if (path === '/pages') return { id: 'newpage' };
    return {};
};
const storeDeps = {
    databaseId: 'db1', notionRequest: fakeRequest,
    richText: (s) => [{ type: 'text', text: { content: s } }],
    paragraphBlock: (s) => ({ type: 'paragraph', paragraph: { rich_text: [{ text: { content: s } }] } }),
    headingBlock: (s) => ({ type: 'heading_3', heading_3: { rich_text: [{ text: { content: s } }] } }),
    writeMarker: async () => {}, listDatabasePages: async () => [], pageTitle: () => '',
    appendBlocks: async (id, blocks) => {
        journal.push({ path: '/blocks/' + id + '/children', opts: { method: 'PATCH', body: { children: blocks } } });
    },
    clearPage: async () => {}, replaceSnapshot: async () => {},
    readSnapshot: async () => null, readMarker: () => null,
};
const notionStore = createBookStore(storeDeps);
await notionStore.ensureSchema();
const patch = journal.find(j => j.opts && j.opts.method === 'PATCH' && j.path === '/databases/db1');
check('ensureSchema: adds missing properties',
    patch && ['Книга', 'Глава', 'Статус', 'Фандом'].every(name => JSON.stringify(patch.opts.body).includes(name)));

journal.length = 0;
const fandomStore = createBookStore({
    ...storeDeps,
    fandomFor: (book) => book === 'Luna.png / a' ? 'Гарри Поттер' : '',
});
await fandomStore.ensureSchema();
journal.length = 0;
const createdWithFandom = await fandomStore.createChapter('Luna.png / a', 1, 'Luna: m0', { kind: 'chapter', index: 1, to: 1 });
const fandomBody = JSON.stringify(journal.find(j => j.path === '/pages').opts.body);
check('createChapter: fandom set', fandomBody.includes('"Фандом"') && fandomBody.includes('Гарри Поттер'), fandomBody);

journal.length = 0;
const createdNoFandom = await fandomStore.createChapter('Other.png / b', 1, 'Other: m0', { kind: 'chapter', index: 1, to: 1 });
const noFandomBody = JSON.stringify(journal.find(j => j.path === '/pages').opts.body);
check('createChapter: no fandom for other book', !noFandomBody.includes('"Фандом"'), noFandomBody);

journal.length = 0;
await fandomStore.writeLiterary('newpage', { title: 'Глава 1. Ночь', prose: 'Текст.', raw: 'Luna: m0', book: 'Luna.png / a' });
const patchBody = JSON.stringify(journal.find(j => j.opts && j.opts.method === 'PATCH' && j.path.startsWith('/pages/')).opts.body);
check('writeLiterary: fandom set', patchBody.includes('"Фандом"') && patchBody.includes('Гарри Поттер'), patchBody);

journal.length = 0;
const created = await notionStore.createChapter('Luna.png / a', 1, 'Luna: m0', { kind: 'chapter', index: 1, to: 1 });
check('createChapter: page id', created.id === 'newpage');
const body = JSON.stringify(journal.find(j => j.path === '/pages').opts.body);
check('createChapter: book select', body.includes('Luna.png / a') && body.includes('"select"'), body);
check('createChapter: chapter number', body.includes('"number":1'), body);
check('createChapter: status raw', body.includes('"сырая"'), body);

journal.length = 0;
await notionStore.writeLiterary('newpage', { title: 'Глава 1. Ночь', prose: 'Абзац один.\n\nАбзац два.', raw: 'Luna: m0' });
const written = journal.filter(j => j.opts && j.opts.method === 'PATCH' && j.path === '/blocks/newpage/children');
const blocks = written.flatMap(j => j.opts.body.children);
check('writeLiterary: prose split into paragraphs', blocks.filter(b => b.type === 'paragraph').length >= 3);
check('writeLiterary: raw kept under heading', JSON.stringify(blocks).includes('Оригинал переписки') && JSON.stringify(blocks).includes('Luna: m0'));

// ---- картинки из сообщений -------------------------------------------------
const imgMsgs = [
    { name: 'Luna', mes: 'Привет\n<weather>cloudy</weather>\n[IMG:✓:/user/images/Luna/iig_1.jpg]' },
    { name: 'User', mes: 'ага [IMG:✗:/user/images/Luna/iig_2.jpg]' },
    { name: 'Luna', mes: '[IMG::/user/images/Luna/iig_3.jpg]' },
];
const pics = extractImages(imgMsgs);
check('extractImages: only generated ones', pics.length === 1 && pics[0].path === '/user/images/Luna/iig_1.jpg', JSON.stringify(pics));
check('extractImages: file name', pics[0] && pics[0].name === 'iig_1.jpg');

// Встроенный генератор Таверны пишет картинку в extra.image, а не в текст.
const sdMsgs = [
    { name: 'Luna', mes: 'Лунный свет', extra: { image: '/user/images/Luna/sd_1.jpg' } },
    { name: 'Luna', mes: 'тот же кадр [IMG:✓:/user/images/Luna/sd_1.jpg]', extra: { image: '/user/images/Luna/sd_1.jpg' } },
    { name: 'Luna', mes: 'без картинки', extra: {} },
];
const sdPics = extractImages(sdMsgs);
check('extractImages: extra.image from built-in generator',
    sdPics.length === 1 && sdPics[0].name === 'sd_1.jpg', JSON.stringify(sdPics));

// Прочие способы вставки: тег, markdown, свайп без текущей картинки.
const mixedMsgs = [
    { mes: '<img src="/user/images/Luna/a.png">' },
    { mes: 'вот ![кадр](/user/images/Luna/b.png)' },
    { mes: 'ничего', extra: { image_swipes: ['/user/images/Luna/c.png'] } },
];
check('extractImages: img tag, markdown, swipes', extractImages(mixedMsgs).length === 3, JSON.stringify(extractImages(mixedMsgs)));

const diag = describeImages([{ mes: 'x', extra: { image: '/a.jpg', title: 't' } }, { mes: '<img src="/b.jpg">' }]);
check('describeImages: names the fields', /extra\.image 1/.test(diag) && /тегов img 1/.test(diag) && /title/.test(diag), diag);
const cleaned = cleanForBook(imgMsgs[0].mes);
check('cleanForBook: image marker and weather gone', cleaned === 'Привет', cleaned);

const upStore = createBookStore({
    ...storeDeps,
    uploadImage: async (path) => 'up-' + path.split('/').pop(),
    readSnapshot: async () => ({ raw: 'raw', images: ['up-a.jpg'] }),
});
journal.length = 0;
await upStore.createChapter('K / c', 2, 'raw', { kind: 'chapter', index: 2, to: 6 }, [{ path: '/user/images/K/a.jpg', name: 'a.jpg' }]);
const uploaded = journal.filter(j => j.path.startsWith('/blocks/')).flatMap(j => j.opts.body.children || []);
check('createChapter: image block added', uploaded.some(b => b.type === 'image' && b.image.file_upload.id === 'up-a.jpg'), JSON.stringify(uploaded));

journal.length = 0;
await upStore.writeLiterary('p2', { title: 'Глава 2', prose: 'Текст.', raw: 'raw' });
const kept = journal.filter(j => j.path === '/blocks/p2/children').flatMap(j => j.opts.body.children);
check('writeLiterary: images survive', kept.some(b => b.type === 'image' && b.image.file_upload.id === 'up-a.jpg'));

// ---- вкладки-истории ------------------------------------------------------
const viewCalls = [];
let existingViews = [{ id: 'v0', name: 'Feed', data_source_id: 'ds1' }];
const viewStore = createBookStore({
    ...storeDeps,
    notionRequest: async (path, opts) => {
        if (path.startsWith('/views')) {
            if (opts && opts.method === 'POST') {
                viewCalls.push(opts.body);
                return { id: 'v1' };
            }
            if (path.startsWith('/views?')) {
                return { results: existingViews.map(view => ({ id: view.id })) };
            }
            return existingViews.find(view => path === '/views/' + view.id) || {};
        }
        return fakeRequest(path, opts);
    },
});
await viewStore.createChapter('Ризанд.png / ⏳• Эхо Песков', 1, 'raw', { kind: 'chapter', index: 1, to: 5 });
check('ensureView: named after the chat', viewCalls[0] && viewCalls[0].name === '⏳• Эхо Песков', JSON.stringify(viewCalls[0]));
check('ensureView: filters by book and sorts by chapter',
    viewCalls[0] && JSON.stringify(viewCalls[0].filter) === JSON.stringify({ property: 'Книга', select: { equals: 'Ризанд.png / ⏳• Эхо Песков' } })
    && JSON.stringify(viewCalls[0].sorts) === JSON.stringify([{ property: 'Глава', direction: 'ascending' }]));
await viewStore.createChapter('Ризанд.png / ⏳• Эхо Песков', 2, 'raw', { kind: 'chapter', index: 2, to: 10 });
check('ensureView: only on the first chapter', viewCalls.length === 1);
existingViews = existingViews.concat([{ id: 'v2', name: '⏳• Эхо Песков', data_source_id: 'ds1' }]);
await viewStore.createChapter('Другой.png / ⏳• Эхо Песков', 1, 'raw', { kind: 'chapter', index: 1, to: 5 });
check('ensureView: no duplicate by name', viewCalls.length === 1);

const pages = [
    { id: 'x1', properties: { Name: { title: [{ plain_text: 'Глава 1' }] }, Книга: { select: { name: 'Luna.png / a' } }, Глава: { number: 1 }, Статус: { select: { name: 'сырая' } } } },
    { id: 'x2', properties: { Name: { title: [{ plain_text: 'Глава 2' }] }, Книга: { select: { name: 'Luna.png / a' } }, Глава: { number: 2 }, Статус: { select: { name: 'литерализована' } } } },
    { id: 'x3', properties: { Name: { title: [{ plain_text: 'Чужая' }] }, Книга: { select: { name: 'Bruno.png / b' } }, Глава: { number: 1 } } },
];
const readingStore = createBookStore({
    ...storeDeps,
    listDatabasePages: async () => pages,
    readMarker: (page) => ({ kind: 'chapter', index: page.properties['Глава'].number, from: 0, to: page.properties['Глава'].number * 5 }),
    readSnapshot: async (id) => ({ kind: 'chapter', raw: 'raw-' + id }),
    pageTitle: (page) => page.properties.Name.title[0].plain_text,
});
const chapters = await readingStore.listChapters('Luna.png / a');
check('listChapters: filters by book', chapters.length === 2 && chapters[0].id === 'x1');
check('listChapters: cursor and status', chapters[0].to === 5 && chapters[1].status === 'литерализована');
check('listChapters: fandom field', chapters[0].fandom === '' && chapters[1].fandom === '');
const fandomPages = [
    { id: 'f1', properties: { Name: { title: [{ plain_text: 'Глава 1' }] }, Книга: { select: { name: 'Luna.png / a' } }, Глава: { number: 1 }, Статус: { select: { name: 'сырая' } }, Фандом: { select: { name: 'Гарри Поттер' } } } },
];
const fandomReadingStore = createBookStore({
    ...storeDeps,
    listDatabasePages: async () => fandomPages,
    readMarker: (page) => ({ kind: 'chapter', index: page.properties['Глава'].number, from: 0, to: page.properties['Глава'].number * 5 }),
    pageTitle: (page) => page.properties.Name.title[0].plain_text,
});
const fandomChapters = await fandomReadingStore.listChapters('Luna.png / a');
check('listChapters: reads fandom from page', fandomChapters.length === 1 && fandomChapters[0].fandom === 'Гарри Поттер', JSON.stringify(fandomChapters));
check('listChapters: raw only on demand', chapters[0].raw === undefined
    && (await readingStore.listChapters('Luna.png / a', { withRaw: true }))[0].raw === 'raw-x1');

// ---- обложка, иконка, оформление -------------------------------------------
journal.length = 0;
const coverStore = createBookStore({
    ...storeDeps,
    coverId: (book) => (book === 'K / c' ? 'cover-1' : ''),
});
await coverStore.createChapter('K / c', 3, 'raw', { kind: 'chapter', index: 3, to: 9 });
const pageBody = journal.find(j => j.path === '/pages').opts.body;
check('createChapter: icon and cover', pageBody.icon.emoji === '📖' && pageBody.cover.file_upload.id === 'cover-1', JSON.stringify(pageBody.icon));
check('createChapter: divider first', JSON.stringify(journal.find(j => j.path.startsWith('/blocks/')).opts.body.children[0]).includes('✦'));

journal.length = 0;
await coverStore.createChapter('Other / d', 2, 'raw', { kind: 'chapter', index: 2, to: 5 });
const plain = journal.find(j => j.path === '/pages').opts.body;
check('createChapter: no cover for other books', !plain.cover && plain.icon.emoji === '📖');

journal.length = 0;
const equipStore = createBookStore({
    ...storeDeps,
    coverId: () => 'cover-1',
    listDatabasePages: async () => pages,
    readMarker: (page) => ({ kind: 'chapter', index: page.properties['Глава'].number, from: 0, to: 5 }),
    pageTitle: (page) => page.properties.Name.title[0].plain_text,
});
const equipped = await equipStore.equip('Luna.png / a');
const pagePatches = journal.filter(j => j.opts && j.opts.method === 'PATCH' && j.path.startsWith('/pages/'));
check('equip: icon and cover on existing chapters',
    equipped.done === 2 && pagePatches.length === 2 && JSON.stringify(pagePatches).includes('cover-1'), equipped.done);

journal.length = 0;
const fandomEquipStore = createBookStore({
    ...storeDeps,
    coverId: () => '',
    fandomFor: (book) => book === 'Luna.png / a' ? 'Гарри Поттер' : '',
    listDatabasePages: async () => pages,
    readMarker: (page) => ({ kind: 'chapter', index: page.properties['Глава'].number, from: 0, to: 5 }),
    pageTitle: (page) => page.properties.Name.title[0].plain_text,
});
const fandomEquipped = await fandomEquipStore.equip('Luna.png / a');
const fandomPagePatches = journal.filter(j => j.opts && j.opts.method === 'PATCH' && j.path.startsWith('/pages/'));
check('equip: fandom set on existing chapters',
    fandomEquipped.done === 2 && fandomPagePatches.length === 2 && JSON.stringify(fandomPagePatches).includes('"Фандом"') && JSON.stringify(fandomPagePatches).includes('Гарри Поттер'), fandomEquipped.done);

// Главы, нарезанные до поддержки картинок, добирают их при оформлении.
journal.length = 0;
const backfillStore = createBookStore({
    ...storeDeps,
    coverId: () => '',
    listDatabasePages: async () => pages,
    readMarker: (page) => ({ kind: 'chapter', index: page.properties['Глава'].number, from: 0, to: 5 }),
    pageTitle: (page) => page.properties.Name.title[0].plain_text,
    readSnapshot: async () => ({ kind: 'chapter', raw: 'raw' }),
    uploadImage: async (path) => 'up-' + path.split('/').pop(),
    imagesFor: async () => [{ path: '/user/images/K/a.jpg', name: 'a.jpg' }],
});
const backfilled = await backfillStore.equip('Luna.png / a');
const backBlocks = journal.filter(j => j.path.startsWith('/blocks/')).flatMap(j => j.opts.body.children || []);
check('equip: fills missing images on old chapters',
    backfilled.done === 2 && backfilled.pictures === 2
    && backBlocks.filter(b => b.type === 'image').length === 2, JSON.stringify(backfilled));

// ---- summary --------------------------------------------------------------
console.log(failures ? `\n${failures} failed` : '\nall ok');
process.exit(failures ? 1 : 0);
