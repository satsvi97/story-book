/* ✦ Selena's Hub — общий файл для всех расширений Selena's Tavern.
 *
 * Кладётся копией в каждое расширение и подключается первым:
 *   import './hub.js';                      // ES-модуль
 *   или <script src="hub.js"></script>      // обычный скрипт
 *
 * Второе расширение не создаст второй хаб: window.SelenaHub уже занят,
 * register() просто допишет себя в список. Порядок загрузки не важен.
 *
 * Использование:
 *   window.SelenaHub?.register({
 *       id: 'scene-panel',
 *       name: 'Scene Panel',
 *       icon: '🌙',
 *       description: 'Состояние сцены и тег [[scene: …]]',
 *       open: () => openModal(),
 *   });
 */
(function () {
    'use strict';

    if (window.SelenaHub) return;

    const CATALOG_URL = 'https://raw.githubusercontent.com/satsvi97/selena-hub/main/catalog.json';
    const BUTTON_ID = 'selena_hub_button';
    const MODAL_ID = 'selena_hub_modal';

    // Встроенная копия каталога: работает без сети и до первого fetch.
    const BUILTIN_CATALOG = [
        { id: 'scene-panel', name: 'Scene Panel', icon: '🌙', description: 'Состояние сцены и тег [[scene: …]]', repo: 'https://github.com/satsvi97/scene-panel' },
        { id: 'magic-aura', name: 'Magic Aura', icon: '✨', description: 'Сцены, небо и частицы вокруг ответа', repo: 'https://github.com/satsvi97/magic-aura' },
        { id: 'lorebook-sync', name: 'Lorebook Sync', icon: '🕯', description: 'Синхронизация лорбуков с Notion', repo: 'https://github.com/satsvi97/lorebook-sync' },
        { id: 'story-book', name: 'Story Book', icon: '📖', description: 'Книга истории чата в Notion', repo: 'https://github.com/satsvi97/story-book' },
    ];

    const registry = new Map();
    let catalog = BUILTIN_CATALOG;
    let catalogLoaded = false;
    let modal = null;

    const STYLE = `
    #${BUTTON_ID} { cursor: pointer; padding: 0 4px; font-size: .85em; line-height: 1; opacity: .55; order: 99; align-self: center; transition: opacity .15s, transform .15s; }
    #${BUTTON_ID}:hover { opacity: 1; transform: scale(1.08); }
    /* подсветка блока в шторке — живёт вне модалки */
    .shub-flash { outline: 2px solid rgba(210,190,255,.75); outline-offset: 2px; border-radius: 8px; }
    #${MODAL_ID} { display: none; margin: 0; padding: 0; border: 0; width: 100vw; height: 100dvh; max-width: none; max-height: none; background: transparent; color: inherit; }
    #${MODAL_ID}[open] { display: flex; align-items: center; justify-content: center; }
    #${MODAL_ID}::backdrop { background: rgba(0,0,0,.55); backdrop-filter: blur(3px); }
    #${MODAL_ID} .shub-card { width: min(520px, 92vw); max-height: 80dvh; overflow: auto; border-radius: 14px; padding: 14px 16px 18px; background: rgba(22,20,28,.97); color: rgb(232,228,240); border: 1px solid rgba(255,255,255,.12); box-shadow: 0 18px 50px rgba(0,0,0,.5); }
    #${MODAL_ID} .shub-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 12px; font-size: 1.05em; letter-spacing: .04em; }
    #${MODAL_ID} .shub-close { cursor: pointer; opacity: .6; font-size: 1.3em; line-height: 1; padding: 0 4px; }
    #${MODAL_ID} .shub-close:hover { opacity: 1; }
    #${MODAL_ID} .shub-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: 10px; }
    #${MODAL_ID} .shub-item { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; padding: 10px 12px; border-radius: 10px; border: 1px solid rgba(255,255,255,.1); background: rgba(255,255,255,.04); color: inherit; font: inherit; text-align: left; cursor: pointer; }
    #${MODAL_ID} .shub-item .shub-icon { font-size: 1.6em; line-height: 1; }
    #${MODAL_ID} .shub-item .shub-name { font-size: .92em; }
    #${MODAL_ID} .shub-item .shub-desc { font-size: .72em; opacity: .6; }
    #${MODAL_ID} .shub-item.is-off { filter: grayscale(1); opacity: .45; }
    #${MODAL_ID} .shub-item.is-none { filter: grayscale(1); opacity: .32; }
    #${MODAL_ID} .shub-item.is-on:hover { border-color: rgba(255,255,255,.28); background: rgba(255,255,255,.09); }
    #${MODAL_ID} .shub-item.is-off:hover, #${MODAL_ID} .shub-item.is-none:hover { opacity: .65; }
    `;

    function injectStyle() {
        if (document.getElementById('selena_hub_style')) return;
        const style = document.createElement('style');
        style.id = 'selena_hub_style';
        style.textContent = STYLE;
        document.head.appendChild(style);
    }

    function isInstalled(id) {
        if (registry.has(id)) return true;
        // Эвристика: расширение писало свои настройки, значит оно стоит, но не зарегистрировалось.
        const settings = window.extension_settings;
        return !!(settings && Object.prototype.hasOwnProperty.call(settings, id));
    }

    function openDrawer() {
        const btn = document.getElementById('extensions-settings-button');
        if (btn && !btn.classList.contains('openDrawer')) btn.click();
    }

    // Находит блок настроек расширения в шторке: по имени или id в тексте.
    function findSettingsBlock(entry) {
        const roots = ['extensions_settings2', 'extensions_settings']
            .map((id) => document.getElementById(id))
            .filter(Boolean);
        const needles = [entry.name, entry.id].filter(Boolean).map((s) => String(s).toLowerCase());
        for (const root of roots) {
            for (const kid of root.children) {
                const text = (kid.textContent || '').toLowerCase();
                if (needles.some((n) => text.includes(n))) return kid;
            }
        }
        return null;
    }

    // Открывает шторку и подсвечивает нужный блок — иначе клик выглядит как «ничего не произошло».
    function revealExtension(entry) {
        openDrawer();
        const block = findSettingsBlock(entry);
        if (!block) return;
        setTimeout(() => {
            try {
                block.scrollIntoView({ block: 'center', behavior: 'smooth' });
                block.classList.add('shub-flash');
                setTimeout(() => block.classList.remove('shub-flash'), 1200);
            } catch (e) { /* ignore */ }
        }, 250);
    }

    // Неоткрытое расширение не запускаем — копируем на него ссылку.
    async function copyLink(url) {
        try {
            await navigator.clipboard.writeText(url);
            return true;
        } catch (e) { /* нет доступа к буферу — пробуем старый способ */ }
        try {
            const ta = document.createElement('textarea');
            ta.value = url;
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            const ok = document.execCommand('copy');
            ta.remove();
            return ok;
        } catch (e) {
            return false;
        }
    }

    function render() {
        if (!modal) return;
        const grid = modal.querySelector('.shub-grid');
        if (!grid) return;
        const byId = new Map(catalog.map((item) => [item.id, item]));
        // Сначала установленные, потом остальные.
        const items = [...registry.values()].map((reg) => ({ ...(byId.get(reg.id) || {}), ...reg, installed: true }));
        for (const item of catalog) {
            if (!registry.has(item.id)) items.push({ ...item, installed: false, present: isInstalled(item.id) });
        }
        grid.textContent = '';
        for (const item of items) {
            const el = document.createElement('button');
            el.type = 'button';
            el.className = 'shub-item ' + (item.installed ? 'is-on' : item.present ? 'is-off' : 'is-none');
            el.title = item.description || '';
            el.innerHTML = '';
            const icon = document.createElement('span');
            icon.className = 'shub-icon';
            icon.textContent = item.icon || '✦';
            const name = document.createElement('span');
            name.className = 'shub-name';
            name.textContent = item.name || item.id;
            const desc = document.createElement('span');
            desc.className = 'shub-desc';
            desc.textContent = item.description || '';
            el.append(icon, name, desc);
            el.addEventListener('click', async () => {
                if (item.installed) {
                    close();
                    const reg = registry.get(item.id);
                    if (reg && typeof reg.open === 'function') {
                        try { reg.open(); } catch (e) { console.error('[selena-hub]', e); }
                    } else {
                        revealExtension(item);
                    }
                } else if (item.present) {
                    close();
                    revealExtension(item);
                } else if (item.repo) {
                    const ok = await copyLink(item.repo);
                    if (!ok) {
                        window.open(item.repo, '_blank', 'noopener');
                        return;
                    }
                    const desc = el.querySelector('.shub-desc');
                    if (!desc) return;
                    if (desc.dataset.orig === undefined) desc.dataset.orig = desc.textContent;
                    desc.textContent = 'ссылка скопирована';
                    clearTimeout(el._shubTimer);
                    el._shubTimer = setTimeout(() => { desc.textContent = desc.dataset.orig; }, 1600);
                }
            });
            grid.appendChild(el);
        }
    }

    async function loadCatalog() {
        if (catalogLoaded) return;
        catalogLoaded = true;
        try {
            const res = await fetch(CATALOG_URL, { cache: 'no-cache' });
            if (!res.ok) return;
            const data = await res.json();
            if (Array.isArray(data) && data.length) {
                catalog = data;
                render();
            }
        } catch (e) {
            /* офлайн — остаёмся на встроенной копии */
        }
    }

    function open() {
        if (!modal) return;
        render();
        if (!modal.open) modal.showModal();
        loadCatalog();
    }

    function close() {
        if (modal && modal.open) modal.close();
    }

    function build() {
        if (document.getElementById(MODAL_ID)) return;
        injectStyle();

        const btn = document.createElement('div');
        btn.id = BUTTON_ID;
        btn.title = "Selena's Hub";
        btn.textContent = '✦';
        const anchor = document.getElementById('leftSendForm');
        if (anchor) anchor.appendChild(btn);
        else document.body.appendChild(btn);
        btn.addEventListener('click', open);

        modal = document.createElement('dialog');
        modal.id = MODAL_ID;
        modal.innerHTML = `<div class="shub-card"><div class="shub-head"><span>✦ Selena's Hub</span><span class="shub-close">×</span></div><div class="shub-grid"></div></div>`;
        document.body.appendChild(modal);
        modal.querySelector('.shub-close').addEventListener('click', close);
        modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
        modal.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
    }

    function register(entry) {
        if (!entry || !entry.id) return;
        registry.set(entry.id, entry);
        if (modal && modal.open) render();
    }

    window.SelenaHub = {
        version: '0.1.0',
        register,
        open,
        close,
        get registered() { return [...registry.keys()]; },
        get catalog() { return catalog; },
    };

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build);
    else build();
})();
