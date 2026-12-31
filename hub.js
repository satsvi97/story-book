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
 * 0.2.0: анимации по умолчанию (свечение краёв, веер карточек, squash,
 * морфинг подписи, кольцо → галочка при копировании/загрузке каталога),
 * prefers-reduced-motion, скоупленные селекторы, кэш isInstalled,
 * кнопка закрытия — настоящий <button>, flash блока настроек.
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
    const HUB_VERSION = '0.2.0';
    const CLOSE_MS = 170;

    // Встроенная копия каталога: работает без сети и до первого fetch.
    const BUILTIN_CATALOG = [
        { id: 'scene-panel', name: 'Scene Panel', icon: '🌙', description: 'Состояние сцены и тег [[scene: …]]', repo: 'https://github.com/satsvi97/scene-panel' },
        { id: 'magic-aura', name: 'Magic Aura', icon: '✨', description: 'Сцены, небо и частицы вокруг ответа', repo: 'https://github.com/satsvi97/magic-aura' },
        { id: 'lorebook-sync', name: 'Lorebook Sync', icon: '🕯', description: 'Синхронизация лорбуков с Notion', repo: 'https://github.com/satsvi97/lorebook-sync' },
        { id: 'story-book', name: 'Story Book', icon: '📖', description: 'Книга истории чата в Notion', repo: 'https://github.com/satsvi97/story-book' },
    ];

    const registry = new Map();
    const installedCache = new Map();
    let catalog = BUILTIN_CATALOG;
    let catalogState = 'idle'; // idle | busy | ok | error
    let modal = null;
    let catalogTimer = 0;

    const RING_SVG = '<span class="shub-ring" aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false">'
        + '<circle class="shub-ring-track" cx="12" cy="12" r="8.5"/>'
        + '<circle class="shub-ring-arc" cx="12" cy="12" r="8.5"/>'
        + '<path class="shub-ring-check" d="M7.5 12.5l3 3 6-6.5"/>'
        + '<path class="shub-ring-x" d="M8.5 8.5l7 7M15.5 8.5l-7 7"/>'
        + '</svg></span>';

    const STYLE = `
    /* ---- токены движения (только внутри хаба) ---- */
    #${MODAL_ID}, #${PANEL_ID} {
        --shub-dur-fast: 160ms;
        --shub-dur-base: 260ms;
        --shub-ease-out: cubic-bezier(.22, 1, .36, 1);
        --shub-ease-spring: cubic-bezier(.34, 1.56, .64, 1);
        --shub-accent: rgba(210, 190, 255, .8);
    }

    /* ---- общие правила диалогов ---- */
    #${PANEL_ID} { display: none; margin: 0; padding: 0; border: 0; width: 100vw; height: 100dvh; max-width: none; max-height: none; background: transparent; color: inherit; }
    #${PANEL_ID}[open] { display: flex; align-items: center; justify-content: center; }
    #${PANEL_ID}::backdrop { background: rgba(0,0,0,.55); }
    #${PANEL_ID}[open]::backdrop { animation: shub-backdrop-in 200ms ease-out both; }
    #${PANEL_ID} .shub-panel-card { position: relative; width: min(640px, 94vw); max-height: 88dvh; display: flex; flex-direction: column; border-radius: 14px; background: rgba(22,20,28,.985); color: rgb(232,228,240); border: 1px solid rgba(255,255,255,.12); box-shadow: 0 18px 50px rgba(0,0,0,.5); }
    #${PANEL_ID}[open] .shub-panel-card { animation: shub-card-in 280ms var(--shub-ease-spring) both; }
    #${PANEL_ID} .shub-panel-body { padding: 4px 16px 18px; overflow: auto; overscroll-behavior: contain; }
    #${PANEL_ID}.is-closing { pointer-events: none; }
    #${PANEL_ID}.is-closing .shub-panel-card { animation: shub-card-out ${CLOSE_MS}ms ease-in both; }
    #${PANEL_ID}.is-closing::backdrop { animation: shub-backdrop-out ${CLOSE_MS}ms ease-in both; }

    #${MODAL_ID} { display: none; margin: 0; padding: 0; border: 0; width: 100vw; height: 100dvh; max-width: none; max-height: none; background: transparent; color: inherit; }
    #${MODAL_ID}[open] { display: flex; align-items: center; justify-content: center; }
    #${MODAL_ID}::backdrop { background: rgba(0,0,0,.55); }
    #${MODAL_ID}[open]::backdrop { animation: shub-backdrop-in 200ms ease-out both; }
    #${MODAL_ID} .shub-card { position: relative; width: min(520px, 92vw); max-height: 80dvh; overflow: auto; overscroll-behavior: contain; border-radius: 14px; padding: 14px 16px 18px; background: rgba(22,20,28,.98); color: rgb(232,228,240); border: 1px solid rgba(255,255,255,.12); box-shadow: 0 18px 50px rgba(0,0,0,.5); }
    #${MODAL_ID}[open] .shub-card { animation: shub-card-in 280ms var(--shub-ease-spring) both; }
    #${MODAL_ID}.is-closing { pointer-events: none; }
    #${MODAL_ID}.is-closing .shub-card { animation: shub-card-out ${CLOSE_MS}ms ease-in both; }
    #${MODAL_ID}.is-closing::backdrop { animation: shub-backdrop-out ${CLOSE_MS}ms ease-in both; }

    /* свечение краёв карточки при открытии */
    #${MODAL_ID} .shub-card::after,
    #${PANEL_ID} .shub-panel-card::after {
        content: '';
        position: absolute;
        inset: 0;
        border-radius: inherit;
        pointer-events: none;
        box-shadow: inset 0 0 24px rgba(210,190,255,.22), 0 0 26px rgba(210,190,255,.28);
        opacity: 0;
        z-index: 2;
    }
    #${MODAL_ID}[open] .shub-card::after,
    #${PANEL_ID}[open] .shub-panel-card::after { animation: shub-edge-glow 1000ms ease-out 1; }

    #${MODAL_ID} .shub-head, #${PANEL_ID} .shub-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 12px; font-size: 1.05em; letter-spacing: .04em; }
    #${PANEL_ID} .shub-head { padding: 14px 16px 0; }
    #${MODAL_ID} .shub-head-title, #${PANEL_ID} .shub-head-title { display: inline-flex; align-items: center; gap: 8px; }
    .shub-close { cursor: pointer; opacity: .6; font-size: 1.3em; line-height: 1; padding: 2px 6px; border: 0; border-radius: 8px; background: transparent; color: inherit; transition: opacity var(--shub-dur-fast) ease, transform var(--shub-dur-base) var(--shub-ease-spring), background var(--shub-dur-fast) ease; }
    .shub-close:hover { opacity: 1; background: rgba(255,255,255,.08); transform: scale(1.12); }
    .shub-close:active { transform: scale(.86); transition-duration: 90ms; }
    #${MODAL_ID} .shub-close:focus-visible, #${PANEL_ID} .shub-close:focus-visible,
    #${MODAL_ID} .shub-item:focus-visible, #${PANEL_ID} .shub-panel-body :focus-visible {
        outline: 2px solid var(--shub-accent); outline-offset: 2px;
    }

    #${MODAL_ID} .shub-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: 10px; }
    #${MODAL_ID} .shub-item { position: relative; display: flex; flex-direction: column; align-items: flex-start; gap: 4px; padding: 10px 12px; border-radius: 10px; border: 1px solid rgba(255,255,255,.1); background: rgba(255,255,255,.04); color: inherit; font: inherit; text-align: left; cursor: pointer;
        transition: transform var(--shub-dur-base) var(--shub-ease-spring), border-color var(--shub-dur-fast) ease, background var(--shub-dur-fast) ease, opacity var(--shub-dur-fast) ease;
        animation: shub-item-in 300ms var(--shub-ease-out) both;
        animation-delay: calc(var(--shub-i, 0) * 32ms);
    }
    #${MODAL_ID} .shub-item:nth-child(n+13) { animation-delay: 0ms; }
    #${MODAL_ID} .shub-item:hover { transform: translateY(-2px); }
    #${MODAL_ID} .shub-item:active { transform: scale(.96); transition-duration: 90ms; }
    #${MODAL_ID} .shub-item .shub-icon { font-size: 1.6em; line-height: 1; display: inline-block; transition: transform var(--shub-dur-base) var(--shub-ease-spring), filter var(--shub-dur-fast) ease, opacity var(--shub-dur-fast) ease; }
    #${MODAL_ID} .shub-item:hover .shub-icon { transform: scale(1.08) rotate(-4deg); }
    #${MODAL_ID} .shub-item.is-copying .shub-icon { filter: blur(3px); opacity: .25; transform: scale(.8); }
    #${MODAL_ID} .shub-item .shub-name { font-size: .92em; }
    #${MODAL_ID} .shub-item .shub-desc { font-size: .72em; opacity: .6; }
    #${MODAL_ID} .shub-item.is-off { opacity: .8; }
    #${MODAL_ID} .shub-item.is-none { opacity: .36; }
    #${MODAL_ID} .shub-item.is-none:hover { opacity: .68; }
    #${MODAL_ID} .shub-item.is-on:hover { border-color: rgba(255,255,255,.28); background: rgba(255,255,255,.09); }

    /* кольцо → галочка внутри карточки при копировании */
    #${MODAL_ID} .shub-item .shub-ring { position: absolute; top: 8px; right: 8px; width: 16px; height: 16px; opacity: 0; pointer-events: none; transition: opacity 120ms ease; }
    #${MODAL_ID} .shub-item .shub-ring svg { width: 16px; height: 16px; overflow: visible; }
    #${MODAL_ID} .shub-ring circle, #${MODAL_ID} .shub-ring path { fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
    #${MODAL_ID} .shub-ring-track { opacity: .25; }
    #${MODAL_ID} .shub-ring-arc { stroke-dasharray: 38 54; opacity: 0; }
    #${MODAL_ID} .shub-ring-check, #${MODAL_ID} .shub-ring-x { stroke-dasharray: 22; stroke-dashoffset: 22; opacity: 0; }
    #${MODAL_ID} .shub-item.is-copying .shub-ring { opacity: 1; }
    #${MODAL_ID} .shub-item.is-copying .shub-ring-arc { opacity: 1; animation: shub-ring-spin .85s linear infinite; transform-origin: 12px 12px; }
    #${MODAL_ID} .shub-item[data-copy="ok"] .shub-ring { opacity: 1; }
    #${MODAL_ID} .shub-item[data-copy="ok"] .shub-ring-arc { opacity: 0; }
    #${MODAL_ID} .shub-item[data-copy="ok"] .shub-ring-check { opacity: 1; stroke: #8fe3a8; stroke-dashoffset: 0; transition: stroke-dashoffset 240ms var(--shub-ease-out); }
    #${MODAL_ID} .shub-item[data-copy="ok"] .shub-ring { animation: shub-ico-pop 320ms var(--shub-ease-spring); }
    #${MODAL_ID} .shub-item[data-copy="error"] .shub-ring { opacity: 1; }
    #${MODAL_ID} .shub-item[data-copy="error"] .shub-ring-arc { opacity: 0; }
    #${MODAL_ID} .shub-item[data-copy="error"] .shub-ring-x { opacity: 1; stroke: #ff8a8a; stroke-dashoffset: 0; transition: stroke-dashoffset 240ms var(--shub-ease-out); }

    /* индикатор загрузки каталога в шапке */
    #${MODAL_ID} .shub-load-state { display: inline-flex; width: 16px; height: 16px; flex: 0 0 16px; }
    #${MODAL_ID} .shub-load-state svg { width: 16px; height: 16px; overflow: visible; }
    #${MODAL_ID} .shub-load-state circle, #${MODAL_ID} .shub-load-state path { fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; opacity: 0; transition: opacity 120ms ease; }
    #${MODAL_ID} .shub-load-state .shub-ring-arc { stroke-dasharray: 38 54; }
    #${MODAL_ID} .shub-load-state .shub-ring-check { stroke-dasharray: 22; stroke-dashoffset: 22; }
    #${MODAL_ID} .shub-load-state[data-state="busy"] .shub-ring-track { opacity: .25; }
    #${MODAL_ID} .shub-load-state[data-state="busy"] .shub-ring-arc { opacity: 1; animation: shub-ring-spin .85s linear infinite; transform-origin: 12px 12px; }
    #${MODAL_ID} .shub-load-state[data-state="ok"] .shub-ring-track { opacity: .25; }
    #${MODAL_ID} .shub-load-state[data-state="ok"] .shub-ring-check { opacity: 1; stroke: #8fe3a8; stroke-dashoffset: 0; transition: stroke-dashoffset 240ms var(--shub-ease-out); }
    #${MODAL_ID} .shub-load-state[data-state="error"] .shub-ring-track { opacity: .25; }
    #${MODAL_ID} .shub-load-state[data-state="error"] .shub-ring-x { opacity: 1; stroke: #ff8a8a; stroke-dashoffset: 0; transition: stroke-dashoffset 240ms var(--shub-ease-out); }

    /* подсветка блока настроек, приехавшего в панель/шторку */
    .shub-flash, .selena-hub-flash { outline: 2px solid rgba(210,190,255,.75); outline-offset: 2px; border-radius: 8px; }

    /* звезда в меню расширений */
    #${WAND_CONTAINER_ID} .fa-star { transition: transform var(--shub-dur-base) var(--shub-ease-spring); }
    #${WAND_CONTAINER_ID}:hover .fa-star { transform: scale(1.15) rotate(8deg); }
    #${WAND_CONTAINER_ID}:active .fa-star { transform: scale(.86); transition-duration: 90ms; }

    @keyframes shub-backdrop-in { from { opacity: 0; } to { opacity: 1; } }
    @keyframes shub-backdrop-out { from { opacity: 1; } to { opacity: 0; } }
    @keyframes shub-card-in {
        from { opacity: 0; transform: translateY(10px) scale(.94); }
        to { opacity: 1; transform: none; }
    }
    @keyframes shub-card-out {
        from { opacity: 1; transform: none; }
        to { opacity: 0; transform: translateY(6px) scale(.96); }
    }
    @keyframes shub-item-in {
        from { opacity: 0; transform: translateY(8px) rotate(-2deg) scale(.92); }
        to { opacity: 1; transform: none; }
    }
    @keyframes shub-edge-glow {
        0% { opacity: 0; }
        30% { opacity: 1; }
        100% { opacity: 0; }
    }
    @keyframes shub-ring-spin { to { transform: rotate(360deg); } }
    @keyframes shub-ico-pop {
        0% { transform: scale(.7); }
        55% { transform: scale(1.18); }
        100% { transform: scale(1); }
    }

    @media (prefers-reduced-motion: reduce) {
        #${MODAL_ID}, #${MODAL_ID} *, #${PANEL_ID}, #${PANEL_ID} *, #${WAND_CONTAINER_ID} * {
            animation-duration: .01ms !important;
            animation-iteration-count: 1 !important;
            transition-duration: .01ms !important;
        }
        #${MODAL_ID} .shub-item:hover, #${MODAL_ID} .shub-item:active, #${MODAL_ID} .shub-item:hover .shub-icon,
        .shub-close:hover, .shub-close:active, #${WAND_CONTAINER_ID}:hover .fa-star, #${WAND_CONTAINER_ID}:active .fa-star {
            transform: none !important;
        }
    }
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

    function prefersReducedMotion() {
        try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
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
        const cacheKey = id + '::' + (name || '');
        if (installedCache.has(cacheKey)) return installedCache.get(cacheKey);

        let found = false;
        const settings = hubSettings();
        if (settings && Object.prototype.hasOwnProperty.call(settings, id)) {
            found = true;
        } else {
            // Установленное расширение всегда оставляет загруженный скрипт
            // или ресурс с именем своей папки — так ловим и те, что не пишут настройки.
            const needles = [id, name].filter(Boolean).map(String);
            const inUrl = (url) => needles.some((n) => url.includes('/' + n + '/'));
            if ([...document.querySelectorAll('script[src]')].some((s) => inUrl(s.getAttribute('src') || ''))) {
                found = true;
            } else {
                try {
                    const entries = performance.getEntriesByType('resource') || [];
                    if (entries.some((e) => inUrl(e.name))) found = true;
                } catch (e) { /* ignore */ }
            }
            if (!found) found = !!findSettingsBlock({ id, name });
        }
        installedCache.set(cacheKey, found);
        return found;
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

    // ── Плавное открытие/закрытие нативных <dialog> ──────────────────────────
    function openDialog(dlg) {
        if (!dlg) return;
        dlg.classList.remove('is-closing');
        if (!dlg.open) dlg.showModal();
    }

    function closeDialog(dlg, onClosed) {
        if (!dlg || !dlg.open) { onClosed?.(); return; }
        if (dlg.classList.contains('is-closing')) return;
        if (prefersReducedMotion()) {
            dlg.close();
            onClosed?.();
            return;
        }
        let done = false;
        const finish = () => {
            if (done) return;
            done = true;
            dlg.removeEventListener('animationend', onEnd);
            dlg.classList.remove('is-closing');
            if (dlg.open) dlg.close();
            onClosed?.();
        };
        const onEnd = (e) => {
            if (e.target === dlg.querySelector('.shub-card, .shub-panel-card')) finish();
        };
        dlg.classList.add('is-closing');
        dlg.addEventListener('animationend', onEnd);
        setTimeout(finish, CLOSE_MS + 90);
    }

    // Морфинг текста подписи (fade + blur), как в остальных расширениях.
    function morphText(el, text, ms = 180) {
        if (!el) return;
        const prev = el.textContent;
        if (prev === text) return;
        if (prefersReducedMotion() || typeof el.animate !== 'function') {
            el.textContent = text;
            return;
        }
        const token = String((Number(el.dataset.shubMorphToken) || 0) + 1);
        el.dataset.shubMorphToken = token;
        const out = el.animate(
            [{ opacity: 1, filter: 'blur(0)', transform: 'translateY(0)' }, { opacity: 0, filter: 'blur(3px)', transform: 'translateY(-3px)' }],
            { duration: Math.round(ms * 0.55), easing: 'ease-in', fill: 'forwards' },
        );
        out.finished.then(() => {
            if (el.dataset.shubMorphToken !== token) return;
            el.textContent = text;
            const back = el.animate(
                [{ opacity: 0, filter: 'blur(3px)', transform: 'translateY(3px)' }, { opacity: 1, filter: 'blur(0)', transform: 'translateY(0)' }],
                { duration: Math.round(ms * 0.7), easing: 'cubic-bezier(.22,1,.36,1)' },
            );
            back.finished.then(() => {
                if (el.dataset.shubMorphToken === token) out.cancel?.();
            }).catch(() => {});
        }).catch(() => {
            if (el.dataset.shubMorphToken === token) el.textContent = text;
        });
    }

    // ── Панель расширения ────────────────────────────────────────────────────
    let panel = null;
    let lifted = null;

    function ensurePanel() {
        if (panel) return panel;
        panel = document.createElement('dialog');
        panel.id = PANEL_ID;
        panel.innerHTML = `<div class="shub-panel-card"><div class="shub-head"><span class="shub-panel-title"></span><button type="button" class="shub-close" aria-label="Закрыть">×</button></div><div class="shub-panel-body"></div></div>`;
        document.body.appendChild(panel);
        panel.querySelector('.shub-close').addEventListener('click', () => closeDialog(panel));
        panel.addEventListener('click', (e) => { if (e.target === panel) closeDialog(panel); });
        panel.addEventListener('cancel', (e) => { e.preventDefault(); closeDialog(panel); });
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

    function flashBlock(block) {
        if (!block) return;
        block.classList.add('selena-hub-flash');
        setTimeout(() => block.classList.remove('selena-hub-flash'), 1200);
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
        flashBlock(block);
        openDialog(dlg);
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

    function setCatalogState(next) {
        catalogState = next;
        const el = modal?.querySelector('.shub-load-state');
        if (el) el.dataset.state = next;
        if (catalogTimer) { clearTimeout(catalogTimer); catalogTimer = 0; }
        if (next === 'ok' || next === 'error') {
            catalogTimer = setTimeout(() => {
                catalogTimer = 0;
                if (catalogState === next) {
                    catalogState = 'idle';
                    const e2 = modal?.querySelector('.shub-load-state');
                    if (e2) e2.dataset.state = 'idle';
                }
            }, 1100);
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
        const frag = document.createDocumentFragment();
        let idx = 0;
        for (const item of items) {
            const el = document.createElement('button');
            el.type = 'button';
            el.className = 'shub-item ' + (item.installed ? 'is-on' : item.present ? 'is-off' : 'is-none');
            el.title = item.description || '';
            el.style.setProperty('--shub-i', String(Math.min(idx, 12)));
            idx++;
            const icon = document.createElement('span');
            icon.className = 'shub-icon';
            icon.textContent = item.icon || '✦';
            const name = document.createElement('span');
            name.className = 'shub-name';
            name.textContent = item.name || item.id;
            const desc = document.createElement('span');
            desc.className = 'shub-desc';
            desc.dataset.shubTxt = item.description || '';
            desc.textContent = item.description || '';
            el.append(icon, name, desc, ringFromHtml());
            el.addEventListener('click', async () => {
                if (item.installed || item.present) {
                    closeDialog(modal);
                    openExtensionPanel(item);
                } else if (item.repo) {
                    if (el.classList.contains('is-copying')) return;
                    el.classList.add('is-copying');
                    delete el.dataset.copy;
                    const ok = await copyLink(item.repo);
                    el.classList.remove('is-copying');
                    if (!ok) {
                        el.dataset.copy = 'error';
                        window.open(item.repo, '_blank', 'noopener');
                        setTimeout(() => { delete el.dataset.copy; }, 1400);
                        return;
                    }
                    el.dataset.copy = 'ok';
                    const descEl = el.querySelector('.shub-desc');
                    const orig = descEl?.dataset.shubTxt || '';
                    morphText(descEl, 'ссылка скопирована', 180);
                    clearTimeout(el._shubTimer);
                    el._shubTimer = setTimeout(() => {
                        delete el.dataset.copy;
                        morphText(descEl, orig, 180);
                    }, 1600);
                }
            });
            frag.appendChild(el);
        }
        grid.appendChild(frag);
    }

    function ringFromHtml() {
        const tpl = document.createElement('template');
        tpl.innerHTML = RING_SVG;
        return tpl.content.firstElementChild;
    }

    async function loadCatalog() {
        if (catalogState === 'busy') return;
        setCatalogState('busy');
        try {
            const res = await fetch(CATALOG_URL, { cache: 'no-cache' });
            if (!res.ok) throw new Error('HTTP ' + res.status);
            const data = await res.json();
            if (Array.isArray(data) && data.length) {
                catalog = data;
                if (modal && modal.open) render();
            }
            setCatalogState('ok');
        } catch (e) {
            /* офлайн — остаёмся на встроенной копии */
            setCatalogState('error');
        }
    }

    function open() {
        if (!modal) return;
        render();
        openDialog(modal);
        loadCatalog();
    }

    function close() {
        if (!modal) return;
        closeDialog(modal);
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
            item.setAttribute('role', 'button');
            item.tabIndex = 0;
            const icon = document.createElement('div');
            icon.className = 'fa-solid fa-star extensionsMenuExtensionButton';
            icon.style.color = MENU_STAR_COLOR;
            const label = document.createElement('span');
            label.textContent = "Selena's Hub";
            item.append(icon, label);
            const activate = () => {
                try {
                    (window.SelenaHub && window.SelenaHub.open ? window.SelenaHub : { open }).open();
                } catch (e) { /* ignore */ }
            };
            item.addEventListener('click', activate);
            item.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activate(); }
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
        modal.innerHTML = `<div class="shub-card"><div class="shub-head"><span class="shub-head-title">✦ Selena's Hub<span class="shub-load-state" data-state="idle" aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false"><circle class="shub-ring-track" cx="12" cy="12" r="8.5"/><circle class="shub-ring-arc" cx="12" cy="12" r="8.5"/><path class="shub-ring-check" d="M7.5 12.5l3 3 6-6.5"/><path class="shub-ring-x" d="M8.5 8.5l7 7M15.5 8.5l-7 7"/></svg></span></span><button type="button" class="shub-close" aria-label="Закрыть">×</button></div><div class="shub-grid"></div></div>`;
        document.body.appendChild(modal);
        modal.querySelector('.shub-close').addEventListener('click', close);
        modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
        modal.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
        modal.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } });
    }

    function register(entry) {
        if (!entry || !entry.id) return;
        registry.set(entry.id, entry);
        installedCache.clear();
        if (modal && modal.open) render();
    }

    window.SelenaHub = {
        version: HUB_VERSION,
        register,
        open,
        close,
        get registered() { return [...registry.keys()]; },
        get catalog() { return catalog; },
    };

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build);
    else build();
})();
