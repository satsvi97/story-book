/* ✦ Selena's Hub — общий файл для всех расширений Selena's Tavern.
 *
 * Кладётся копией в каждое расширение и подключается первым:
 *   import './hub.js';                      // ES-модуль
 *   или <script src="hub.js"></script>      // обычный скрипт
 *
 * Второе расширение не создаст второй хаб: window.SelenaHub уже занят,
 * register() просто допишет себя в список. Порядок загрузки не важен.
 *
 * 0.1.3: единственная точка входа — золотая звезда в меню расширений (палочка).
 * Кнопки в баре ввода больше нет; если её оставила старая копия (0.1.0),
 * она удаляется, а пункт меню добавляется даже после чужой старой копии.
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

    const CATALOG_URL = 'https://raw.githubusercontent.com/satsvi97/selena-hub/main/catalog.json';
    const WAND_CONTAINER_ID = 'selena_hub_wand_container';
    const MODAL_ID = 'selena_hub_modal';
    const PANEL_ID = 'selena_hub_panel';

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
    /* подсветка блока в шторке — живёт вне модалки */
    .shub-flash { outline: 2px solid rgba(210,190,255,.75); outline-offset: 2px; border-radius: 8px; }
    #${PANEL_ID} { display: none; margin: 0; padding: 0; border: 0; width: 100vw; height: 100dvh; max-width: none; max-height: none; background: transparent; color: inherit; }
    #${PANEL_ID}[open] { display: flex; align-items: center; justify-content: center; }
    #${PANEL_ID}::backdrop { background: rgba(0,0,0,.55); backdrop-filter: blur(3px); }
    #${PANEL_ID} .shub-panel-card { width: min(640px, 94vw); max-height: 88dvh; display: flex; flex-direction: column; border-radius: 14px; background: rgba(22,20,28,.98); color: rgb(232,228,240); border: 1px solid rgba(255,255,255,.12); box-shadow: 0 18px 50px rgba(0,0,0,.5); }
    #${PANEL_ID} .shub-panel-body { padding: 4px 16px 18px; overflow: auto; }
    #${MODAL_ID} { display: none; margin: 0; padding: 0; border: 0; width: 100vw; height: 100dvh; max-width: none; max-height: none; background: transparent; color: inherit; }
    #${MODAL_ID}[open] { display: flex; align-items: center; justify-content: center; }
    #${MODAL_ID}::backdrop { background: rgba(0,0,0,.55); backdrop-filter: blur(3px); }
    #${MODAL_ID} .shub-card { width: min(520px, 92vw); max-height: 80dvh; overflow: auto; border-radius: 14px; padding: 14px 16px 18px; background: rgba(22,20,28,.97); color: rgb(232,228,240); border: 1px solid rgba(255,255,255,.12); box-shadow: 0 18px 50px rgba(0,0,0,.5); }
    .shub-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 12px; font-size: 1.05em; letter-spacing: .04em; }
    #${PANEL_ID} .shub-head { padding: 14px 16px 0; }
    .shub-close { cursor: pointer; opacity: .6; font-size: 1.3em; line-height: 1; padding: 0 4px; }
    .shub-close:hover { opacity: 1; }
    #${MODAL_ID} .shub-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: 10px; }
    #${MODAL_ID} .shub-item { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; padding: 10px 12px; border-radius: 10px; border: 1px solid rgba(255,255,255,.1); background: rgba(255,255,255,.04); color: inherit; font: inherit; text-align: left; cursor: pointer; }
    #${MODAL_ID} .shub-item .shub-icon { font-size: 1.6em; line-height: 1; }
    #${MODAL_ID} .shub-item .shub-name { font-size: .92em; }
    #${MODAL_ID} .shub-item .shub-desc { font-size: .72em; opacity: .6; }
    #${MODAL_ID} .shub-item.is-off { opacity: .8; }
    #${MODAL_ID} .shub-item.is-none { filter: grayscale(1); opacity: .32; }
    #${MODAL_ID} .shub-item.is-on:hover { border-color: rgba(255,255,255,.28); background: rgba(255,255,255,.09); }
    #${MODAL_ID} .shub-item.is-off:hover, #${MODAL_ID} .shub-item.is-none:hover { opacity: .65; }
    `;

    // ── Совместимость со старой копией хаба (0.1.0) ──────────────────────────
    // 0.1.0 рисовала звезду ✦ прямо в #leftSendForm (она ела место в баре ввода)
    // и не добавляла пункт в меню расширений, а также занимала window.SelenaHub.
    // Если такая копия загрузилась первой — дочищаем: убираем звезду и ставим пункт.
    if (window.SelenaHub) {
        try {
            removeInputBarButton();
            ensureMenuEntry();
        } catch (e) { /* ignore */ }
        return;
    }

    function injectStyle() {
        if (document.getElementById('selena_hub_style')) return;
        const style = document.createElement('style');
        style.id = 'selena_hub_style';
        style.textContent = STYLE;
        document.head.appendChild(style);
    }

    function hubSettings() {
        try {
            const ctx = window.SillyTavern?.getContext?.();
            if (ctx && ctx.extensionSettings) return ctx.extensionSettings;
        } catch (e) { /* ignore */ }
        return window.extension_settings || null;
    }

    function isInstalled(id, name) {
        if (registry.has(id)) return true;

        const settings = hubSettings();
        if (settings && Object.prototype.hasOwnProperty.call(settings, id)) return true;

        // Установленное расширение всегда оставляет загруженный скрипт
        // или ресурс с именем своей папки — так ловим и те, что не пишут настройки.
        const needles = [id, name].filter(Boolean).map(String);
        const inUrl = (url) => needles.some((n) => url.includes('/' + n + '/'));
        if ([...document.querySelectorAll('script[src]')].some((s) => inUrl(s.getAttribute('src') || ''))) return true;
        try {
            const entries = performance.getEntriesByType('resource') || [];
            if (entries.some((e) => inUrl(e.name))) return true;
        } catch (e) { /* ignore */ }

        return !!findSettingsBlock({ id, name });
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

    // Открывает панель расширения: его блок настроек временно переезжает в диалог.
    let panel = null;
    let lifted = null;

    function ensurePanel() {
        if (panel) return panel;
        panel = document.createElement('dialog');
        panel.id = PANEL_ID;
        panel.innerHTML = `<div class="shub-panel-card"><div class="shub-head"><span class="shub-panel-title"></span><span class="shub-close">×</span></div><div class="shub-panel-body"></div></div>`;
        document.body.appendChild(panel);
        panel.querySelector('.shub-close').addEventListener('click', () => panel.close());
        panel.addEventListener('click', (e) => { if (e.target === panel) panel.close(); });
        panel.addEventListener('close', restoreLifted);
        return panel;
    }

    // Вернуть блок на место в шторке — без этого расширение останется без настроек до перезагрузки.
    function restoreLifted() {
        if (!lifted) return;
        const { node, parent, next } = lifted;
        lifted = null;
        if (!parent) return;
        parent.insertBefore(node, next && next.parentNode === parent ? next : null);
    }

    function openExtensionPanel(entry) {
        const reg = registry.get(entry.id);
        if (reg && typeof reg.open === 'function') {
            try {
                if (reg.open() !== false) return;
            } catch (e) { console.error('[selena-hub]', e); }
        }
        const block = findSettingsBlock(entry);
        if (!block) { openDrawer(); return; }
        const dlg = ensurePanel();
        restoreLifted();
        lifted = { node: block, parent: block.parentNode, next: block.nextSibling };
        dlg.querySelector('.shub-panel-title').textContent = '✦ ' + (entry.name || entry.id);
        dlg.querySelector('.shub-panel-body').appendChild(block);
        // Панели ST часто свёрнуты — разворачиваем, иначе в окне один заголовок.
        const toggle = block.querySelector('.inline-drawer-toggle');
        const content = block.querySelector('.inline-drawer-content');
        if (toggle && content && getComputedStyle(content).display === 'none') toggle.click();
        dlg.showModal();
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
            if (!registry.has(item.id)) items.push({ ...item, installed: false, present: isInstalled(item.id, item.name) });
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
                if (item.installed || item.present) {
                    close();
                    openExtensionPanel(item);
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

    // Пункт в меню расширений (иконка палочки), всегда последним.
    // Звезда золотая — в цвет бабочки Dreamweaver, чтобы отличалась от системных.
    const MENU_STAR_COLOR = '#f5c46b';

    // Наследие 0.1.0: кнопка ✦ в баре ввода. Её больше нет — убираем, если осталась.
    function removeInputBarButton() {
        for (const id of ['selena_hub_button']) {
            const el = document.getElementById(id);
            if (el) el.remove();
        }
    }

    function ensureMenuEntry() {
        const menu = document.getElementById('extensionsMenu');
        if (!menu) return null;
        let container = document.getElementById(WAND_CONTAINER_ID);
        if (!container) {
            container = document.createElement('div');
            container.id = WAND_CONTAINER_ID;
            container.className = 'extension_container';

            const item = document.createElement('div');
            item.id = 'selena_hub_menu_item';
            item.className = 'list-group-item flex-container flexGap5';
            item.title = "Selena's Hub";
            const icon = document.createElement('div');
            icon.className = 'fa-solid fa-star extensionsMenuExtensionButton';
            icon.style.color = MENU_STAR_COLOR;
            const label = document.createElement('span');
            label.textContent = "Selena's Hub";
            item.append(icon, label);
            item.addEventListener('click', () => {
                try {
                    (window.SelenaHub && window.SelenaHub.open ? window.SelenaHub : { open }).open();
                } catch (e) { /* ignore */ }
            });
            container.appendChild(item);
        }
        menu.appendChild(container);
        return container;
    }

    function build() {
        injectStyle();
        removeInputBarButton();
        ensureMenuEntry();
        const menuButton = document.getElementById('extensionsMenuButton');
        if (menuButton && menuButton.dataset.selenaHubBound !== '1') {
            menuButton.dataset.selenaHubBound = '1';
            menuButton.addEventListener('click', ensureMenuEntry, true);
        }
        if (document.getElementById(MODAL_ID)) return;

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
        version: '0.1.3',
        register,
        open,
        close,
        get registered() { return [...registry.keys()]; },
        get catalog() { return catalog; },
    };

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build);
    else build();
})();
