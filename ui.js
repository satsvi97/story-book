/**
 * Панель «Книга»: персонаж, чат, профиль подключения, две кнопки.
 * Вся работа с Notion и моделью приходит из index.js через hooks.
 */

export function initBookUi(hooks) {
    const { status, progress, busy, getSettings, persist, listCharacters, listChats, sync, literalize, profiles } = hooks;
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
            for (const file of await listChats(avatar)) {
                $chat.append(jQuery('<option>').val(file).text(file));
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

    async function run(label, action) {
        busy(true);
        progress(label + '...');
        try {
            const result = await action();
            status(label + ': ' + result, 'ok');
        } catch (err) {
            status(label + ': ' + err.message, 'error');
        } finally {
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
            return '+' + result.created + ' глав, пропущено ' + result.skipped;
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
