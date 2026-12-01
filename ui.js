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
    if (!$character.length || !$chat.length) {
        return;
    }

    async function fillChats() {
        const avatar = String($character.val() || '');
        $chat.empty();
        if (!avatar) {
            return;
        }
        try {
            // Открытый в Таверне чат выбираем сами: иначе панель стоит на другом,
            // а литерализация отказывается работать при визуально верном выборе.
            const open = String(currentChatId() || '');
            let chosen = '';
            for (const file of await listChats(avatar)) {
                $chat.append(jQuery('<option>').val(file).text(file));
                if (file === open) {
                    chosen = file;
                }
            }
            if (chosen) {
                $chat.val(chosen);
            }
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

    async function run(label, action) {
        // Класс disabled — только вид; без флага двойной клик запускает два прогона разом.
        if (running) {
            return;
        }
        running = true;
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

    $character.on('change', fillChats);

    jQuery('#sb_sync').on('click', function () {
        const avatar = String($character.val() || '');
        const file = String($chat.val() || '');
        if (!avatar || !file) {
            status('Выбери персонажа и чат', 'error');
            return;
        }
        run('Нарезка глав', async () => {
            const result = await sync({ avatar, files: [file] });
            return '+' + result.created + ' глав, картинок ' + (result.pictures || 0) + ', пропущено ' + result.skipped;
        });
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
        });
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
        });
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
            return;
        }
        await run('Обложка', async () => {
            await uploadCover(file, avatar + ' / ' + chat);
            return 'загружена';
        });
        const state = getSettings().covers[avatar + ' / ' + chat] ? 'загружена' : 'не загружена';
        jQuery('#sb_cover_state').text(state);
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
        });
    });

    fillCharacters();
    fillProfiles();
}
