/**
 * 扇扇的 AI 万事屋 · iPad 圣诞树九宫格展台主控制器
 *
 * 核心流程：
 *   1. 九宫格态：8 棵实时 3D 渲染圣诞树 + 第 9 格双码定制牌
 *   2. 点击任意圣诞树 → 丝滑进入全屏手势舞台，并自动激活/申请手势交互权限
 *   3. 舞台态支持：张开手掌展开星环、握拳聚树、比耶送祝福、手背涡轮旋转、捏合看卡、挥手切卡
 *   4. 摆摊守护：摄像头一次开启全天常驻，舞台无人操作 90 秒自动回归九宫格招揽下一位游客
 */

import { BRAND_INFO, GESTURE_GUIDE, THEMES, THEME_MAP } from './themes.js';
import { NoelShowcaseEngine } from './engine.js';
import { GestureEngine } from './gestures.js';
import { unlockAudio, playChime, toggleMute } from './audio.js';

const IDLE_RETURN_SECONDS = 90;

const dom = {
    canvas: document.getElementById('gl-canvas'),
    gridView: document.getElementById('grid-view'),
    treeGrid: document.getElementById('tree-grid'),
    stageView: document.getElementById('stage-view'),

    btnGridCam: document.getElementById('btn-grid-cam'),
    btnGridMute: document.getElementById('btn-grid-mute'),
    btnGridQr: document.getElementById('btn-grid-qr'),

    btnBackGrid: document.getElementById('btn-back-grid'),
    btnIdleLock: document.getElementById('btn-idle-lock'),
    idleCountdown: document.getElementById('idle-countdown'),
    btnStageCam: document.getElementById('btn-stage-cam'),
    btnStageMute: document.getElementById('btn-stage-mute'),
    btnStageQr: document.getElementById('btn-stage-qr'),

    stageTreeName: document.getElementById('stage-tree-name'),
    stageTreeSub: document.getElementById('stage-tree-sub'),

    gestureToast: document.getElementById('gesture-toast'),
    gestureToastIcon: document.getElementById('gesture-toast-icon'),
    gestureToastText: document.getElementById('gesture-toast-text'),

    greetingCard: document.getElementById('greeting-card'),
    btnCloseGreeting: document.getElementById('btn-close-greeting'),
    greetingTitle: document.getElementById('greeting-title'),
    greetingTo: document.getElementById('greeting-to'),
    greetingLines: document.getElementById('greeting-lines'),

    handMonitor: document.getElementById('hand-monitor'),
    webcam: document.getElementById('webcam'),
    handOverlay: document.getElementById('hand-overlay'),
    btnMonitorEnable: document.getElementById('btn-monitor-enable'),
    gestureStatusText: document.getElementById('gesture-status-text'),

    gesturePad: document.getElementById('gesture-pad'),
    themeSwitcher: document.getElementById('theme-switcher'),

    qrModal: document.getElementById('qr-modal'),
    btnCloseQr: document.getElementById('btn-close-qr'),
    btnCopyWechat: document.getElementById('btn-copy-wechat'),
};

const appState = {
    view: 'grid', // 'grid' | 'stage'
    currentThemeId: THEMES[0].id,
    activeGesture: 'fist',
    camState: 'idle',
    camUserDismissed: false,
    autoCamTried: false,
    idleLocked: false,
    idleRemaining: IDLE_RETURN_SECONDS,
    toastTimer: null,
};

let engine = null;
let gestureEngine = null;

/* ==========================================================================
   1. 渲染九宫格、手势坞、主题快切胶囊
   ========================================================================== */

function buildGrid() {
    const frag = document.createDocumentFragment();
    const slots = [];

    for (const theme of THEMES) {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'tree-card';
        card.dataset.themeId = theme.id;
        card.style.setProperty('--card-accent', theme.accentHex);
        card.setAttribute('aria-label', `点击体验 ${theme.name} 圣诞树`);

        const viewport = document.createElement('div');
        viewport.className = 'tree-viewport';
        viewport.dataset.slotId = theme.id;

        const top = document.createElement('div');
        top.className = 'tree-card-top';
        top.innerHTML = `
            <span class="tree-tag">${theme.tag}</span>
            <span class="tree-swatch" style="background:linear-gradient(135deg, ${theme.swatch[0]}, ${theme.swatch[1]})"></span>
        `;

        const foot = document.createElement('div');
        foot.className = 'tree-card-foot';
        foot.innerHTML = `
            <div>
                <div class="tree-card-name">${theme.name}</div>
                <div class="tree-card-sub">${theme.brandSub}</div>
            </div>
            <span class="tree-enter-badge">点击互动</span>
        `;

        card.append(viewport, top, foot);
        card.addEventListener('click', () => enterStage(theme.id));
        frag.appendChild(card);
        slots.push({ id: theme.id, el: viewport });
    }

    // 第 9 格：双码定制展台卡
    const customCard = document.createElement('button');
    customCard.type = 'button';
    customCard.className = 'custom-card';
    customCard.setAttribute('aria-label', '扫码添加微信或进入官网定制专属圣诞树');
    customCard.innerHTML = `
        <div class="custom-card-head">
            <h2 class="custom-card-title">定制专属圣诞树</h2>
            <span class="custom-card-cta">轻点放大双码 ↗</span>
        </div>
        <div class="custom-qr-row">
            <div class="mini-qr-item">
                <div class="mini-qr-wrap">
                    <img src="${BRAND_INFO.wechatQr}" alt="扇扇微信二维码">
                </div>
                <span class="mini-qr-label">微信 · ${BRAND_INFO.wechat}</span>
            </div>
            <div class="mini-qr-item">
                <div class="mini-qr-wrap">
                    <img src="${BRAND_INFO.websiteQr}" alt="扇扇个人网页二维码">
                </div>
                <span class="mini-qr-label">官网 · cedar00.com</span>
            </div>
        </div>
        <div class="custom-card-foot">
            <span>可放照片 · 专属祝福 · 音乐</span>
            <span>${BRAND_INFO.location}</span>
        </div>
    `;
    customCard.addEventListener('click', openQrModal);
    frag.appendChild(customCard);

    dom.treeGrid.replaceChildren(frag);
    return slots;
}

function buildGesturePad() {
    const frag = document.createDocumentFragment();
    for (const item of GESTURE_GUIDE) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'gesture-chip';
        btn.dataset.gesture = item.id;
        btn.title = item.action;
        btn.innerHTML = `
            <span class="g-ico" aria-hidden="true">${item.icon}</span>
            <span class="g-txt">
                <strong>${item.name}</strong>
                <small>${item.short}</small>
            </span>
        `;
        btn.addEventListener('click', () => {
            unlockAudio();
            resetIdleTimer();
            triggerGestureAction(item.id, 'touch');
        });
        frag.appendChild(btn);
    }
    dom.gesturePad.replaceChildren(frag);
}

function buildThemeSwitcher() {
    const frag = document.createDocumentFragment();
    for (const theme of THEMES) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.role = 'tab';
        btn.className = 'theme-pill';
        btn.dataset.themeId = theme.id;
        btn.innerHTML = `
            <span class="tp-dot" style="background:linear-gradient(135deg, ${theme.swatch[0]}, ${theme.swatch[1]})"></span>
            <span>${theme.name}</span>
        `;
        btn.addEventListener('click', () => {
            unlockAudio();
            resetIdleTimer();
            selectStageTheme(theme.id);
        });
        frag.appendChild(btn);
    }
    dom.themeSwitcher.replaceChildren(frag);
}

/* ==========================================================================
   2. 视图切换：九宫格 <-> 全屏手势交互舞台
   ========================================================================== */

function enterStage(themeId) {
    unlockAudio();
    playChime('select');

    appState.view = 'stage';
    document.body.classList.remove('mode-grid');
    document.body.classList.add('mode-stage');
    dom.stageView.hidden = false;

    selectStageTheme(themeId, false);
    engine.setViewMode('stage', themeId);
    engine.setInteractionMode('TREE', { turboSpin: false });
    highlightGesture('fist');
    hideGreetingCard();
    resetIdleTimer();

    // 激活手势引擎：已常驻则 0 延迟接管；尚未开启则首次点树自动申请一次权限（在点击手势同步栈内，兼容 iPad Safari）
    if (gestureEngine) {
        gestureEngine.setActive(true);
        if (!gestureEngine.isRunning() && !appState.camUserDismissed && !appState.autoCamTried) {
            appState.autoCamTried = true;
            gestureEngine.start().catch(() => {});
        }
    }
}

function backToGrid() {
    unlockAudio();
    playChime('compact');

    appState.view = 'grid';
    document.body.classList.remove('mode-stage');
    document.body.classList.add('mode-grid');
    dom.stageView.hidden = true;
    hideGreetingCard();

    if (gestureEngine) {
        gestureEngine.setActive(false);
    }
    if (engine) {
        engine.setHandControl(false, 0, 0);
        engine.setViewMode('grid');
    }
}

function selectStageTheme(themeId, playSound = true) {
    const theme = THEME_MAP[themeId] || THEMES[0];
    appState.currentThemeId = theme.id;

    dom.stageTreeName.textContent = theme.name;
    dom.stageTreeSub.textContent = theme.brandSub;
    document.documentElement.style.setProperty('--accent', theme.accentHex);

    for (const pill of dom.themeSwitcher.querySelectorAll('.theme-pill')) {
        const active = pill.dataset.themeId === theme.id;
        pill.classList.toggle('active', active);
        pill.setAttribute('aria-selected', String(active));
    }

    syncGreetingContent(theme);

    if (engine && appState.view === 'stage') {
        engine.setStageTheme(theme.id);
        engine.triggerCelebrationPulse();
    }
    if (playSound) playChime('select');
}

/* ==========================================================================
   3. 6 大手势响应（同时服务摄像头识别 + 触屏点击兜底）
   ========================================================================== */

function triggerGestureAction(gesture, source = 'camera') {
    if (appState.view !== 'stage' || !engine) return;
    resetIdleTimer();

    if (gesture === 'open') {
        hideGreetingCard();
        engine.setInteractionMode('GALAXY', { turboSpin: false });
        playChime('expand');
        highlightGesture('open');
        showToast('🖐', '张开手掌 · 星环绽放');
    } else if (gesture === 'fist') {
        hideGreetingCard();
        engine.setInteractionMode('TREE', { turboSpin: false });
        playChime('compact');
        highlightGesture('fist');
        showToast('✊', '握紧拳头 · 聚拢圣诞树');
    } else if (gesture === 'vsign') {
        engine.setInteractionMode('GREETINGS', { turboSpin: false });
        engine.triggerCelebrationPulse();
        showGreetingCard();
        playChime('greeting');
        highlightGesture('vsign');
        showToast('✌️', '比耶成功 · 圣诞祝福送达');
    } else if (gesture === 'back') {
        hideGreetingCard();
        engine.setInteractionMode('GALAXY', { turboSpin: true });
        playChime('sparkle');
        highlightGesture('back');
        showToast('🤚', '手背涡轮 · 极速星河旋转');
    } else if (gesture === 'pinch') {
        hideGreetingCard();
        engine.setInteractionMode('MEMORY', { turboSpin: false });
        playChime('swipe');
        highlightGesture('pinch');
        showToast('🤏', '双指捏合 · 聚焦纪念拍立得');
    } else if (gesture === 'swipe') {
        hideGreetingCard();
        const st = engine.getStageState();
        if (st.interactionMode === 'TREE') {
            engine.setInteractionMode('MEMORY', { turboSpin: false });
        }
        engine.stepMemoryCard(1);
        playChime('swipe');
        highlightGesture('swipe');
        showToast('👋', source === 'touch' ? '已切换下一张圣诞纪念卡' : '挥手切卡 · 下一张纪念卡');
    }
}

function highlightGesture(id) {
    appState.activeGesture = id;
    for (const chip of dom.gesturePad.querySelectorAll('.gesture-chip')) {
        chip.classList.toggle('active', chip.dataset.gesture === id);
    }
}

function showToast(icon, text) {
    dom.gestureToastIcon.textContent = icon;
    dom.gestureToastText.textContent = text;
    dom.gestureToast.hidden = false;
    clearTimeout(appState.toastTimer);
    appState.toastTimer = setTimeout(() => {
        dom.gestureToast.hidden = true;
    }, 2200);
}

function syncGreetingContent(theme) {
    dom.greetingTitle.textContent = theme.letterTitle;
    dom.greetingTo.textContent = theme.letterTo;
    dom.greetingLines.innerHTML = theme.letterLines.map((line) => `<p>${line}</p>`).join('');
}

function showGreetingCard() {
    const theme = THEME_MAP[appState.currentThemeId] || THEMES[0];
    syncGreetingContent(theme);
    dom.greetingCard.hidden = false;
}

function hideGreetingCard() {
    dom.greetingCard.hidden = true;
}

/* ==========================================================================
   4. 摄像头常驻开关与状态同步
   ========================================================================== */

function updateCameraUI({ on, state }) {
    appState.camState = state;
    const isLive = state === 'live';
    const isBusy = state === 'requesting' || state === 'loading-model';

    dom.handMonitor.dataset.state = state;

    for (const btn of [dom.btnGridCam, dom.btnStageCam]) {
        btn.dataset.cam = state;
        btn.setAttribute('aria-pressed', String(Boolean(on)));
        const label = btn.querySelector('.btn-label');
        if (!label) continue;
        if (isLive) {
            label.textContent = btn === dom.btnGridCam ? '手势已就绪' : '手势运行中';
        } else if (isBusy) {
            label.textContent = '手势加载中…';
        } else {
            label.textContent = btn === dom.btnGridCam ? '开启展台手势' : '开启手势';
        }
    }
}

async function toggleCamera() {
    unlockAudio();
    resetIdleTimer();
    if (!gestureEngine) return;

    if (gestureEngine.isRunning()) {
        appState.camUserDismissed = true;
        gestureEngine.stop();
        if (engine) engine.setHandControl(false, 0, 0);
        return;
    }

    appState.camUserDismissed = false;
    appState.autoCamTried = true;
    gestureEngine.setActive(appState.view === 'stage');
    await gestureEngine.start();
}

/* ==========================================================================
   5. 定制双码弹窗 & 静音 & 闲置自动回九宫格
   ========================================================================== */

function openQrModal() {
    unlockAudio();
    resetIdleTimer();
    if (!dom.qrModal.open) {
        dom.qrModal.showModal();
    }
}

function closeQrModal() {
    if (dom.qrModal.open) {
        dom.qrModal.close();
    }
}

async function copyWechatId() {
    const text = BRAND_INFO.wechat;
    const btn = dom.btnCopyWechat;
    const old = btn.textContent;
    try {
        await navigator.clipboard.writeText(text);
        btn.textContent = `已复制微信号：${text}`;
    } catch {
        const ta = document.createElement('textarea');
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
        btn.textContent = `已复制：${text}`;
    }
    setTimeout(() => {
        btn.textContent = old;
    }, 1800);
}

function syncMuteUI() {
    const muted = toggleMute();
    const icon = muted ? '🔇' : '🔊';
    dom.btnGridMute.textContent = icon;
    dom.btnStageMute.textContent = icon;
}

function resetIdleTimer() {
    appState.idleRemaining = IDLE_RETURN_SECONDS;
    renderIdleLabel();
}

function renderIdleLabel() {
    if (appState.idleLocked) {
        dom.idleCountdown.textContent = '已锁定当前树';
        dom.btnIdleLock.classList.add('locked');
    } else {
        dom.idleCountdown.textContent = `自动回宫格 ${appState.idleRemaining}s`;
        dom.btnIdleLock.classList.remove('locked');
    }
}

function startIdleTicker() {
    setInterval(() => {
        if (appState.view !== 'stage' || appState.idleLocked || dom.qrModal.open) return;
        appState.idleRemaining -= 1;
        if (appState.idleRemaining <= 0) {
            backToGrid();
        } else {
            renderIdleLabel();
        }
    }, 1000);
}

/* ==========================================================================
   6. 启动引导
   ========================================================================== */

function boot() {
    const slots = buildGrid();
    buildGesturePad();
    buildThemeSwitcher();

    engine = new NoelShowcaseEngine(dom.canvas, THEMES);
    engine.bindGridSlots(slots);
    engine.setViewMode('grid');

    gestureEngine = new GestureEngine({
        videoEl: dom.webcam,
        overlayCanvas: dom.handOverlay,
        onStatus: (text) => {
            dom.gestureStatusText.textContent = text;
        },
        onCameraState: (st) => {
            updateCameraUI(st);
        },
        onGesture: (gesture) => {
            if (gesture !== 'none' && appState.view === 'stage') {
                triggerGestureAction(gesture, 'camera');
            }
        },
        onHandMove: (x, y, detected) => {
            const isDetected = typeof x === 'object' ? Boolean(x?.detected) : Boolean(detected);
            const nx = typeof x === 'object' ? Number(x?.x || 0) : Number(x || 0);
            const ny = typeof x === 'object' ? Number(x?.y || 0) : Number(y || 0);
            if (appState.view === 'stage' && engine) {
                engine.setHandControl(isDetected, nx, ny);
                if (isDetected) resetIdleTimer();
            }
        },
        onSwipe: (delta) => {
            if (appState.view === 'stage' && engine) {
                resetIdleTimer();
                hideGreetingCard();
                const st = engine.getStageState();
                if (st.interactionMode === 'TREE') {
                    engine.setInteractionMode('MEMORY', { turboSpin: false });
                }
                engine.stepMemoryCard(delta);
                playChime('swipe');
                highlightGesture('swipe');
                showToast('👋', delta > 0 ? '挥手切卡 · 下一张纪念卡' : '挥手切卡 · 上一张纪念卡');
            }
        },
    });

    // 后台静默预加载 MediaPipe WASM 与手势模型（不弹权限框，待游客点击或摊主开启时秒进）
    setTimeout(() => {
        gestureEngine.preload();
    }, 1500);

    // 事件绑定
    dom.btnGridCam.addEventListener('click', toggleCamera);
    dom.btnStageCam.addEventListener('click', toggleCamera);
    dom.btnMonitorEnable.addEventListener('click', toggleCamera);

    dom.btnGridMute.addEventListener('click', syncMuteUI);
    dom.btnStageMute.addEventListener('click', syncMuteUI);

    dom.btnGridQr.addEventListener('click', openQrModal);
    dom.btnStageQr.addEventListener('click', openQrModal);
    dom.btnCloseQr.addEventListener('click', closeQrModal);
    dom.btnCopyWechat.addEventListener('click', copyWechatId);

    dom.qrModal.addEventListener('click', (e) => {
        if (e.target === dom.qrModal) closeQrModal();
    });

    dom.btnBackGrid.addEventListener('click', backToGrid);
    dom.btnCloseGreeting.addEventListener('click', () => {
        hideGreetingCard();
        engine.setInteractionMode('TREE', { turboSpin: false });
        highlightGesture('fist');
    });

    dom.btnIdleLock.addEventListener('click', () => {
        appState.idleLocked = !appState.idleLocked;
        resetIdleTimer();
    });

    // 舞台态任意触摸/拖拽自动刷新闲置计时
    for (const evt of ['pointerdown', 'touchstart', 'wheel']) {
        window.addEventListener(
            evt,
            () => {
                if (appState.view === 'stage') resetIdleTimer();
            },
            { passive: true }
        );
    }

    // 支持键盘快捷键调试与电脑端体验
    window.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            if (dom.qrModal.open) closeQrModal();
            else if (!dom.greetingCard.hidden) hideGreetingCard();
            else if (appState.view === 'stage') backToGrid();
        }
        if (appState.view === 'stage' && !dom.qrModal.open) {
            if (e.key === '1') triggerGestureAction('open', 'touch');
            if (e.key === '2') triggerGestureAction('fist', 'touch');
            if (e.key === '3') triggerGestureAction('vsign', 'touch');
            if (e.key === '4') triggerGestureAction('back', 'touch');
            if (e.key === '5') triggerGestureAction('pinch', 'touch');
            if (e.key === '6') triggerGestureAction('swipe', 'touch');
        }
    });

    // 暴露调试句柄（方便 Playwright 验收与二次扩展）
    window.NOEL_SHOWCASE = {
        enterStage,
        backToGrid,
        selectStageTheme,
        triggerGestureAction,
        openQrModal,
        closeQrModal,
        getState: () => ({ ...appState, engine: engine?.getStageState() }),
    };

    startIdleTicker();
}

boot();
