/**
 * Панель «Книга»: персонаж, чат, профиль подключения, две кнопки.
 * Вся работа с Notion и моделью приходит из index.js через hooks.
 */

import { explainNotionError } from './book.js';

export function initBookUi(hooks) {
    const { status, progress, busy, getSettings, persist, listCharacters, listChats, currentChatId, sync, literalize, profiles, equip, uploadCover } = hooks;
    const $character = jQuery('#sb_character');
    const $chat = jQuery('#sb_chat');
    const $profile = jQuery('#sb_profile');
    const $fandom = jQuery('#sb_fandom');
    if (!$character.length || !$chat.length || !$fandom.length) {
        return;
    }

    const $chatSearch = jQuery('#sb_chat_search');
    let chatFiles = [];

    function renderChatOptions(filterText, preferred) {
        const query = String(filterText || '').trim().toLowerCase();
        const visible = query ? chatFiles.filter((file) => file.toLowerCase().includes(query)) : chatFiles;
        $chat.empty();
        for (const file of visible) {
            $chat.append(jQuery('<option>').val(file).text(file));
        }
        if (preferred && visible.includes(preferred)) {
            $chat.val(preferred);
        } else if (preferred && !query) {
            $chat.val(preferred);
        }
    }

    $chatSearch.on('input', function () {
        renderChatOptions(jQuery(this).val(), String($chat.val() || ''));
    });

    async function fillChats() {
        const avatar = String($character.val() || '');
        chatFiles = [];
        $chat.empty();
        $chatSearch.val('');
        if (!avatar) {
            updateFandomField();
            return;
        }
        try {
            // Открытый в Таверне чат выбираем сами: иначе панель стоит на другом,
            // а литерализация отказывается работать при визуально верном выборе.
            const open = String(currentChatId() || '');
            chatFiles = (await listChats(avatar)).map(String);
            renderChatOptions('', open);
            updateFandomField();
        } catch (err) {
            status('Не удалось прочитать список чатов: ' + err.message, 'error');
        }
    }

    async function fillCharacters() {
        $character.empty();
        try {
            for (const character of await listCharacters()) {
                $character.append(jQuery('<option>').val(character.avatar).text(character.name || character.avatar));
            }
        } catch (err) {
            status('Не удалось прочитать список персонажей: ' + err.message, 'error');
        }
        await fillChats();
    }

    async function fillProfiles() {
        $profile.empty().append(jQuery('<option>').val('').text('Текущее подключение'));
        try {
            for (const profile of await profiles()) {
                $profile.append(jQuery('<option>').val(profile.id).text(profile.name));
            }
        } catch (err) {
            // Connection Manager выключен — остаётся текущее подключение.
        }
        $profile.val(getSettings().profileId || '');
    }

    let running = false;

    async function run(label, action, trigger = null) {
        // Класс disabled — только вид; без флага двойной клик запускает два прогона разом.
        if (running) {
            return;
        }
        running = true;
        if (trigger) trigger.dataset.sbTriggered = '1';
        busy(true);
        progress(label + '...');
        try {
            const result = await action();
            status(label + ': ' + result, 'ok');
        } catch (err) {
            status(label + ': ' + explainNotionError(err.message), 'error');
        } finally {
            running = false;
            busy(false);
            progress('');
        }
    }

    jQuery('#sb_per_chapter')
        .val(getSettings().perChapter)
        .on('input', function () {
            getSettings().perChapter = Math.max(1, Number(jQuery(this).val()) || 1);
            persist();
        });

    jQuery('#sb_style')
        .val(getSettings().style)
        .on('input', function () {
            getSettings().style = String(jQuery(this).val());
            persist();
        });

    // Затемнение под модальными окнами: CSS-переменная только на своих
    // контейнерах/диалогах (не на :root) и запись раз в кадр.
    let opacityRaf = 0;
    function applyOverlayOpacity(value) {
        const opacity = Math.max(0, Math.min(1, Number(value)));
        if (!Number.isFinite(opacity)) return;
        cancelAnimationFrame(opacityRaf);
        opacityRaf = requestAnimationFrame(() => {
            for (const el of document.querySelectorAll('.story-book-settings, dialog.sb-dialog')) {
                el.style.setProperty('--sb-overlay-opacity', String(opacity));
            }
            const label = document.getElementById('sb_overlay_opacity_value');
            if (label) label.textContent = Math.round(opacity * 100) + '%';
        });
    }

    jQuery('#sb_overlay_opacity')
        .val(getSettings().overlayOpacity)
        .on('input', function () {
            const value = Math.max(0, Math.min(1, Number(jQuery(this).val())));
            getSettings().overlayOpacity = value;
            applyOverlayOpacity(value);
            persist();
        });
    applyOverlayOpacity(getSettings().overlayOpacity);

    jQuery('#sb_auto_slice')
        .prop('checked', Boolean(getSettings().autoSlice))
        .on('change', function () {
            getSettings().autoSlice = Boolean(this.checked);
            persist();
        });

    jQuery('#sb_auto_lit')
        .prop('checked', Boolean(getSettings().autoLiterize))
        .on('change', function () {
            getSettings().autoLiterize = Boolean(this.checked);
            persist();
        });

    $profile.on('change', function () {
        getSettings().profileId = String(jQuery(this).val() || '');
        persist();
    });

    // ---- Фандом книги -----------------------------------------------------
    function bookOfCurrent() {
        const avatar = String($character.val() || '');
        const file = String($chat.val() || '');
        return avatar && file ? avatar + ' / ' + file : '';
    }

    function allFandomNames() {
        const map = getSettings().fandoms || {};
        const seen = new Set();
        for (const value of Object.values(map)) {
            const name = String(value || '').trim();
            if (name) {
                seen.add(name);
            }
        }
        return Array.from(seen).sort((a, b) => a.localeCompare(b, 'ru'));
    }

    function refreshFandomOptions() {
        const book = bookOfCurrent();
        const current = book ? String(getSettings().fandoms[book] || '') : '';
        const names = allFandomNames();
        $fandom.empty();
        $fandom.append(jQuery('<option>').val('').text('— не указан —'));
        for (const name of names) {
            $fandom.append(jQuery('<option>').val(name).text(name));
        }
        if (current && !names.includes(current)) {
            $fandom.append(jQuery('<option>').val(current).text(current));
        }
        $fandom.val(current);
        refreshCoverState();
    }

    function refreshCoverState() {
        const book = bookOfCurrent();
        const $state = jQuery('#sb_cover_state');
        const charName = String($character.find('option:selected').text() || '').trim();
        const chatName = String($chat.find('option:selected').text() || '').trim();
        const nowText = charName && chatName ? charName + ' · ' + chatName : 'выбери персонажа и чат';
        for (const id of ['sb_teaser_now', 'sb_dialog_now']) {
            const el = document.getElementById(id);
            if (el) el.textContent = nowText;
        }
        if (!book) {
            $state.text('');
            return;
        }
        $state.text(getSettings().covers[book] ? 'обложка загружена' : 'обложка не загружена');
    }

    // updateFandomField оставлен алиасом: его зовёт fillChats после смены чата.
    function updateFandomField() {
        refreshFandomOptions();
    }

    function setFandomForCurrent(name) {
        const book = bookOfCurrent();
        if (!book) {
            return;
        }
        const value = String(name || '').trim();
        const map = Object.assign({}, getSettings().fandoms);
        // Пустая строка = «без фандома», но выбор уже сделан: больше не спрашиваем.
        map[book] = value;
        getSettings().fandoms = map;
        persist();
        refreshFandomOptions();
    }

    $fandom.on('change', function () {
        setFandomForCurrent(jQuery(this).val() || '');
    });

    $chat.on('change', refreshFandomOptions);

    /**
     * Окошко фандома: подсказывает уже созданные (datalist), позволяет ввести новый.
     * Возвращает имя, '' (без фандома) или null (отмена).
     */
    function modalOpacity() {
        return String(getSettings().overlayOpacity ?? 0.55);
    }

    function askFandom(prefill) {
        return new Promise(resolve => {
            const names = allFandomNames();
            const listId = 'sb_fandom_list_' + Date.now();
            const dialog = document.createElement('dialog');
            dialog.className = 'sb-dialog sb-fandom-dialog';
            dialog.style.setProperty('--sb-overlay-opacity', modalOpacity());
            dialog.setAttribute('aria-label', 'Фандом книги');

            const box = document.createElement('div');
            box.className = 'sb-modal sb-fandom-modal';

            const title = document.createElement('div');
            title.className = 'sb-modal-title';
            title.textContent = 'Фандом книги';
            const hint = document.createElement('div');
            hint.className = 'sb-modal-hint';
            hint.textContent = 'Введи название фандома или выбери из уже созданных.';
            const input = document.createElement('input');
            input.type = 'text';
            input.className = 'text_pole';
            input.autocomplete = 'off';
            input.placeholder = 'например, Гарри Поттер';
            input.value = prefill || '';
            input.setAttribute('list', listId);
            const datalist = document.createElement('datalist');
            datalist.id = listId;
            for (const name of names) {
                const option = document.createElement('option');
                option.value = name;
                datalist.appendChild(option);
            }

            const buttons = document.createElement('div');
            buttons.className = 'sb-modal-buttons';
            const save = document.createElement('button');
            save.type = 'button';
            save.className = 'menu_button';
            save.textContent = 'Сохранить';
            const cancel = document.createElement('button');
            cancel.type = 'button';
            cancel.className = 'menu_button';
            cancel.textContent = 'Отмена';
            buttons.append(save, cancel);
            box.append(title, hint, input, datalist, buttons);
            dialog.appendChild(box);
            document.body.appendChild(dialog);

            let done = false;
            const finish = (value) => {
                if (done) return;
                done = true;
                if (dialog.open) dialog.close();
                dialog.remove();
                resolve(value);
            };
            save.addEventListener('click', () => finish(String(input.value || '').trim()));
            cancel.addEventListener('click', () => finish(null));
            dialog.addEventListener('click', (event) => {
                if (event.target === dialog) finish(null);
            });
            dialog.addEventListener('cancel', (event) => {
                event.preventDefault();
                finish(null);
            });
            input.addEventListener('keydown', (event) => {
                if (event.key === 'Enter') {
                    event.preventDefault();
                    finish(String(input.value || '').trim());
                }
            });
            dialog.showModal();
            requestAnimationFrame(() => input.focus());
        });
    }

    jQuery('#sb_fandom_new').on('click', async function () {
        const book = bookOfCurrent();
        if (!book) {
            status('Сначала выбери персонажа и чат', 'error');
            return;
        }
        const name = await askFandom(getSettings().fandoms[book] || '');
        if (name !== null) {
            setFandomForCurrent(name);
        }
    });

    $character.on('change', function () {
        fillChats();
    });

    jQuery('#sb_sync').on('click', async function () {
        const avatar = String($character.val() || '');
        const file = String($chat.val() || '');
        if (!avatar || !file) {
            status('Выбери персонажа и чат', 'error');
            return;
        }
        const book = avatar + ' / ' + file;
        // Новая книга: спрашиваем фандом один раз. Отмена — не режем.
        if (!Object.hasOwn(getSettings().fandoms, book)) {
            const name = await askFandom(getSettings().fandoms[book] || '');
            if (name === null) {
                return;
            }
            setFandomForCurrent(name);
        }
        run('Нарезка глав', async () => {
            const result = await sync({ avatar, files: [file] });
            return '+' + result.created + ' глав, картинок ' + (result.pictures || 0) + ', пропущено ' + result.skipped;
        }, this);
    });

    jQuery('#sb_literalize').on('click', function () {
        const avatar = String($character.val() || '');
        const file = String($chat.val() || '');
        if (!avatar || !file) {
            status('Выбери персонажа и чат', 'error');
            return;
        }
        run('Литерализация', async () => {
            const result = await literalize({ avatar, file });
            return result.done + ' глав, ошибок ' + result.failed;
        }, this);
    });

    jQuery('#sb_equip').on('click', function () {
        const avatar = String($character.val() || '');
        const file = String($chat.val() || '');
        if (!avatar || !file) {
            status('Выбери персонажа и чат', 'error');
            return;
        }
        run('Оформление', async () => {
            const result = await equip({ avatar, file });
            return result.done + ' глав оформлено, картинок ' + (result.pictures || 0)
                + (result.diagnostic ? ' · ' + result.diagnostic : '');
        }, this);
    });

    /**
     * Окно обрезки обложки. Шапка в Notion — широкая тонкая полоса,
     * поэтому по умолчанию режем под 5:2 (1500×600).
     * Возвращает File для загрузки или null (отмена).
     */
    function cropCover(file) {
        return new Promise(resolve => {
            const objectUrl = URL.createObjectURL(file);
            const dialog = document.createElement('dialog');
            dialog.className = 'sb-dialog sb-crop-dialog';
            dialog.style.setProperty('--sb-overlay-opacity', modalOpacity());
            dialog.setAttribute('aria-label', 'Обложка книги');
            const $box = jQuery('<div class="sb-modal sb-crop-modal"></div>');
            $box.append(jQuery('<div class="sb-modal-title"></div>').text('Обложка книги'));
            $box.append(jQuery('<div class="sb-modal-hint"></div>')
                .text('Обрежь картинку под горизонтальную шапку Notion (5:2) или сохрани как есть.'));

            const $ratio = jQuery('<select class="text_pole sb-crop-ratio">'
                + '<option value="2.5">5:2 — шапка Notion</option>'
                + '<option value="1.7777777778">16:9</option>'
                + '<option value="free">Свободная обрезка</option>'
                + '</select>');
            const $stage = jQuery('<div class="sb-crop-stage"></div>');
            const $img = jQuery('<img alt="Обложка">').attr('src', objectUrl);
            $stage.append($img);
            $box.append($ratio, $stage);

            const $buttons = jQuery('<div class="sb-modal-buttons"></div>');
            const $crop = jQuery('<div class="menu_button"></div>').text('✂ Обрезать и сохранить');
            const $asIs = jQuery('<div class="menu_button"></div>').text('Сохранить как есть');
            const $cancel = jQuery('<div class="menu_button"></div>').text('Отмена');
            $buttons.append($crop, $asIs, $cancel);
            $box.append($buttons);
            dialog.appendChild($box[0]);
            document.body.appendChild(dialog);

            let cropper = null;
            let done = false;
            const cleanup = () => {
                if (cropper) {
                    try { cropper.destroy(); } catch (err) { /* уже разрушен */ }
                    cropper = null;
                }
                URL.revokeObjectURL(objectUrl);
                if (dialog.open) dialog.close();
                dialog.remove();
            };
            const finish = (value) => {
                if (done) {
                    return;
                }
                done = true;
                cleanup();
                resolve(value);
            };

            $img[0].onload = () => {
                if (typeof Cropper === 'undefined') {
                    return; // Cropper не загрузился — остаётся «Сохранить как есть»
                }
                cropper = new Cropper($img[0], {
                    aspectRatio: 2.5,
                    viewMode: 1,
                    dragMode: 'move',
                    autoCropArea: 1,
                    responsive: true,
                    checkCrossOrigin: false,
                    background: true,
                });
            };
            $img[0].onerror = () => {
                status('Не удалось открыть картинку', 'error');
                finish(null);
            };

            $ratio.on('change', function () {
                if (!cropper) {
                    return;
                }
                const value = String(jQuery(this).val() || '');
                cropper.setAspectRatio(value === 'free' ? NaN : Number(value));
            });

            $crop.on('click', () => {
                if (!cropper) {
                    finish(file);
                    return;
                }
                const free = String($ratio.val() || '') === 'free';
                const canvas = cropper.getCroppedCanvas(free
                    ? { maxWidth: 1500, maxHeight: 600 }
                    : { width: 1500, height: 600 });
                if (!canvas) {
                    finish(file);
                    return;
                }
                canvas.toBlob(blob => {
                    if (!blob) {
                        finish(null);
                        return;
                    }
                    const name = String(file.name || 'cover').replace(/\.[^.]+$/, '') + '.jpg';
                    finish(new File([blob], name, { type: 'image/jpeg' }));
                }, 'image/jpeg', 0.92);
            });
            $asIs.on('click', () => finish(file));
            $cancel.on('click', () => finish(null));
            dialog.addEventListener('click', (event) => {
                if (event.target === dialog) {
                    finish(null);
                }
            });
            dialog.addEventListener('cancel', (event) => {
                event.preventDefault();
                finish(null);
            });
            dialog.showModal();
        });
    }

    jQuery('.story-book-settings .sb-cover-button').on('keydown', function (event) {
        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            document.getElementById('sb_cover')?.click();
        }
    });

    jQuery('#sb_cover').on('change', async function () {
        const file = this.files && this.files[0];
        if (!file) {
            return;
        }
        const avatar = String($character.val() || '');
        const chat = String($chat.val() || '');
        if (!avatar || !chat) {
            status('Выбери персонажа и чат, чтобы знать, какой книге обложка', 'error');
            this.value = '';
            return;
        }
        const chosen = await cropCover(file);
        // Сбрасываем input, чтобы можно было выбрать тот же файл ещё раз.
        this.value = '';
        if (!chosen) {
            return;
        }
        await run('Обложка', async () => {
            await uploadCover(chosen, avatar + ' / ' + chat);
            return 'загружена';
        }, this);
        refreshCoverState();
    });

    jQuery('#sb_rewrite').on('click', function () {
        const avatar = String($character.val() || '');
        const file = String($chat.val() || '');
        if (!avatar || !file) {
            status('Выбери персонажа и чат', 'error');
            return;
        }
        if (!confirm('Переписать все главы этой истории заново? Старый текст будет заменён.')) {
            return;
        }
        run('Перепись глав', async () => {
            const result = await literalize({ avatar, file, redo: true });
            return result.done + ' глав, ошибок ' + result.failed;
        }, this);
    });

    refreshFandomOptions();
    fillCharacters();
    fillProfiles();
}
