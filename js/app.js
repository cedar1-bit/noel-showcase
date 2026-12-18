/**
 * 扇扇的 AI 万事屋 · iPad 圣诞树全横屏沉浸展台主控制器
 *
 * 升级特性：
 *   1. 全横屏展台：横屏原生满铺，竖屏设备自动旋转 90° 全横屏展示所有 8 棵圣诞树与交互
 *   2. 隐藏界面 + 全屏显示：顶栏与舞台底部双入口；隐藏界面后 100% 纯净无遮挡，手势识别照常生效，双击空白或点右上角极淡浮标恢复
 *   3. 治愈系热门圣诞 BGM：4 首冬日热门治愈旋律自动淡入联奏、一键切歌、暂停/静音及本地 MP3 导入
 */

import { BRAND_INFO, GESTURE_GUIDE, THEMES, THEME_MAP } from './themes.js';
import { NoelShowcaseEngine } from './engine.js';
import { GestureEngine } from './gestures.js';
import {
    unlockAudio,
    playChime,
    toggleMute,
    startBgm,
    toggleBgm,
    nextTrack,
    getBgmState,
    setBgmChangeCallback,
    loadCustomBgmFile,
} from './audio.js';

const IDLE_RETURN_SECONDS = 90;

const dom = {
    shell: document.getElementById('landscape-shell'),
    canvas: document.getElementById('gl-canvas'),
    gridView: document.getElementById('grid-view'),
    treeGrid: document.getElementById('tree-grid'),
    stageView: document.getElementById('stage-view'),

    btnGridBgm: document.getElementById('btn-grid-bgm'),
    gridBgmTitle: document.getElementById('grid-bgm-title'),
    btnGridNextTrack: document.getElementById('btn-grid-next-track'),
    btnGridCam: document.getElementById('btn-grid-cam'),
    btnGridHideUi: document.getElementById('btn-grid-hide-ui'),
    btnGridFullscreen: document.getElementById('btn-grid-fullscreen'),
    btnGridQr: document.getElementById('btn-grid-qr'),

    btnBackGrid: document.getElementById('btn-back-grid'),
    btnStageBgm: document.getElementById('btn-stage-bgm'),
    stageBgmTitle: document.getElementById('stage-bgm-title'),
    btnStageNextTrack: document.getElementById('btn-stage-next-track'),
    btnIdleLock: document.getElementById('btn-idle-lock'),
    idleCountdown: document.getElementById('idle-countdown'),
    btnStageCam: document.getElementById('btn-stage-cam'),
    btnStageQr: document.getElementById('btn-stage-qr'),

    btnStageHideUi: document.getElementById('btn-stage-hide-ui'),
    btnStageFullscreen: document.getElementById('btn-stage-fullscreen'),
    stageFsLabel: document.getElementById('stage-fs-label'),
    btnStageMute: document.getElementById('btn-stage-mute'),
    btnCustomBgm: document.getElementById('btn-custom-bgm'),
    bgmFileInput: document.getElementById('bgm-file-input'),

    restoreUiBar: document.getElementById('restore-ui-bar'),
    btnRestoreUi: document.getElementById('btn-restore-ui'),
    btnRestoreFs: document.getElementById('btn-restore-fs'),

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
    uiHidden: false,
    landscapeRotated: false,
    bgmAutoStarted: false,
    bgmUserPaused: false,
    toastTimer: null,
    lastCanvasTapTime: 0,
};

let engine = null;
let gestureEngine = null;

/* ==========================================================================
   1. 全横屏外壳自适应（横屏原生满铺，竖屏自动旋转 90° 横屏）
   ========================================================================== */

function syncLandscapeOrientation() {
    const isPortrait = window.innerHeight > window.innerWidth + 16;
    appState.landscapeRotated = isPortrait;
    dom.shell.classList.toggle('force-landscape', isPortrait);

    if (engine) {
        engine.setLandscapeRotated(isPortrait);
    }
}

/* ==========================================================================
   2. 隐藏界面（纯净沉浸）与浏览器全屏控制
   ========================================================================== */

function setUiHidden(hidden) {
    appState.uiHidden = Boolean(hidden);
    document.body.classList.toggle('ui-hidden', appState.uiHidden);
    dom.restoreUiBar.hidden = !appState.uiHidden;
    dom.btnStageHideUi.classList.toggle('active-on', appState.uiHidden);
    dom.btnGridHideUi.classList.toggle('active-on', appState.uiHidden);

    if (appState.uiHidden) {
        showToast('👁', '已隐藏界面进入纯净模式 · 手势照常有效，双击画面或点右上角恢复', 3000);
    }

    // 九宫格隐藏顶栏后槽位变大，通知 3D 引擎立刻重算视口
    requestAnimationFrame(() => {
        if (engine) engine.notifyLayoutChange();
    });
}

function getFullscreenElement() {
    return document.fullscreenElement || document.webkitFullscreenElement || null;
}

function syncFullscreenUI() {
    const active = Boolean(getFullscreenElement());
    dom.btnGridFullscreen.textContent = active ? '✕ 退出全屏' : '⛶ 全屏';
    dom.btnGridFullscreen.classList.toggle('active-on', active);
    dom.stageFsLabel.textContent = active ? '退出全屏' : '全屏显示';
    dom.btnStageFullscreen.classList.toggle('active-on', active);
    dom.btnRestoreFs.textContent = active ? '✕ 退出全屏' : '⛶ 全屏';

    requestAnimationFrame(() => {
        syncLandscapeOrientation();
        if (engine) engine.notifyLayoutChange();
    });
}

async function toggleFullscreen() {
    ensureBgmStartedOnce();
    resetIdleTimer();

    const fsEl = getFullscreenElement();
    if (fsEl) {
        try {
            if (document.exitFullscreen) await document.exitFullscreen();
            else if (document.webkitExitFullscreen) await document.webkitExitFullscreen();
        } catch {
            // ignore
        }
        syncFullscreenUI();
        return;
    }

    const root = document.documentElement;
    const req = root.requestFullscreen || root.webkitRequestFullscreen;
    if (typeof req === 'function') {
        try {
            await req.call(root);
            if (screen.orientation && typeof screen.orientation.lock === 'function') {
                screen.orientation.lock('landscape').catch(() => {});
            }
            syncFullscreenUI();
            showToast('⛶', '已进入全屏横屏展示模式', 2200);
            return;
        } catch {
            // iPadOS Safari 可能拒绝非 video 全屏，自动回落至纯净隐藏界面模式
        }
    }

    // iPadOS Safari 优雅兜底：直接开启隐藏界面最大化画面，并提示添加到主屏幕可去地址栏
    if (!appState.uiHidden) {
        setUiHidden(true);
    }
    showToast('⛶', '已开启满屏纯净展示 · iPad Safari 点分享「添加到主屏幕」可彻底去地址栏', 4200);
}

/* ==========================================================================
   3. 治愈系热门圣诞 BGM 同步与首次交互自动解锁
   ========================================================================== */

function ensureBgmStartedOnce() {
    unlockAudio();
    if (!appState.bgmAutoStarted && !appState.bgmUserPaused) {
        appState.bgmAutoStarted = true;
        startBgm();
    }
}

function syncBgmUI(st = getBgmState()) {
    const label = st.playing
        ? st.track?.title || '治愈圣诞 BGM'
        : `已暂停 · ${st.track?.title || '治愈圣诞 BGM'}`;

    dom.gridBgmTitle.textContent = label;
    dom.stageBgmTitle.textContent = label;
    dom.btnGridBgm.classList.toggle('playing', st.playing && !st.muted);
    dom.btnStageBgm.classList.toggle('playing', st.playing && !st.muted);
    dom.btnStageMute.textContent = st.muted ? '🔇' : '🔊';
}

function handleToggleBgm() {
    unlockAudio();
    resetIdleTimer();
    const playing = toggleBgm();
    appState.bgmAutoStarted = true;
    appState.bgmUserPaused = !playing;
    const st = getBgmState();
    syncBgmUI(st);
    showToast('♪', playing ? `正在播放：${st.track.title}` : '已暂停背景音乐', 1800);
}

function handleNextTrack() {
    unlockAudio();
    resetIdleTimer();
    appState.bgmAutoStarted = true;
    appState.bgmUserPaused = false;
    const track = nextTrack();
    syncBgmUI();
    showToast('♪', `已切换治愈圣诞曲：${track.title}`, 2200);
}

/* ==========================================================================
   4. 渲染九宫格、手势坞、主题快切胶囊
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
            ensureBgmStartedOnce();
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
            ensureBgmStartedOnce();
            resetIdleTimer();
            selectStageTheme(theme.id);
        });
        frag.appendChild(btn);
    }
    dom.themeSwitcher.replaceChildren(frag);
}

/* ==========================================================================
   5. 视图切换：九宫格 <-> 全屏手势交互舞台
   ========================================================================== */

function enterStage(themeId) {
    ensureBgmStartedOnce();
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

    if (gestureEngine) {
        gestureEngine.setActive(true);
        if (!gestureEngine.isRunning() && !appState.camUserDismissed && !appState.autoCamTried) {
            appState.autoCamTried = true;
            gestureEngine.start().catch(() => {});
        }
    }
}

function backToGrid() {
    ensureBgmStartedOnce();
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
        requestAnimationFrame(() => engine.notifyLayoutChange());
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
   6. 6 大手势响应（同时服务摄像头识别 + 触屏点击兜底）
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

function showToast(icon, text, durationMs = 2200) {
    dom.gestureToastIcon.textContent = icon;
    dom.gestureToastText.textContent = text;
    dom.gestureToast.hidden = false;
    clearTimeout(appState.toastTimer);
    appState.toastTimer = setTimeout(() => {
        dom.gestureToast.hidden = true;
    }, durationMs);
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
   7. 摄像头常驻开关与状态同步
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
    ensureBgmStartedOnce();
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
   8. 定制双码弹窗 & 静音 & 闲置自动回九宫格
   ========================================================================== */

function openQrModal() {
    ensureBgmStartedOnce();
    resetIdleTimer();
    dom.qrModal.hidden = false;
}

function closeQrModal() {
    dom.qrModal.hidden = true;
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
    ensureBgmStartedOnce();
    const muted = toggleMute();
    dom.btnStageMute.textContent = muted ? '🔇' : '🔊';
    syncBgmUI();
    showToast(muted ? '🔇' : '🔊', muted ? '已静音' : '已恢复声音', 1500);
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
        if (appState.view !== 'stage' || appState.idleLocked || !dom.qrModal.hidden) return;
        appState.idleRemaining -= 1;
        if (appState.idleRemaining <= 0) {
            backToGrid();
        } else {
            renderIdleLabel();
        }
    }, 1000);
}

/* ==========================================================================
   9. 启动引导
   ========================================================================== */

function boot() {
    const slots = buildGrid();
    buildGesturePad();
    buildThemeSwitcher();

    engine = new NoelShowcaseEngine(dom.canvas, THEMES);
    engine.bindGridSlots(slots);
    syncLandscapeOrientation();
    engine.setViewMode('grid');

    setBgmChangeCallback(syncBgmUI);
    syncBgmUI();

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
            let nx = typeof x === 'object' ? Number(x?.x || 0) : Number(x || 0);
            let ny = typeof x === 'object' ? Number(x?.y || 0) : Number(y || 0);
            // 竖屏强制横屏旋转 90° 时对齐掌心移动轴向
            if (appState.landscapeRotated) {
                const rx = ny;
                const ry = -nx;
                nx = rx;
                ny = ry;
            }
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

    // 后台静默预加载 MediaPipe WASM 与手势模型
    setTimeout(() => {
        gestureEngine.preload();
    }, 1500);

    // 监听窗口尺寸变化与横竖屏翻转，始终维持横屏展台
    window.addEventListener('resize', () => {
        syncLandscapeOrientation();
    }, { passive: true });
    window.addEventListener('orientationchange', () => {
        setTimeout(syncLandscapeOrientation, 120);
    }, { passive: true });
    document.addEventListener('fullscreenchange', syncFullscreenUI);
    document.addEventListener('webkitfullscreenchange', syncFullscreenUI);

    // 任意首次触摸/点击静默解锁并温柔淡入最新热门治愈圣诞 BGM
    const unlockOnce = () => {
        ensureBgmStartedOnce();
    };
    window.addEventListener('pointerdown', unlockOnce, { once: true, passive: true });

    // BGM 播放/暂停、切歌、本地导入 MP3
    dom.btnGridBgm.addEventListener('click', handleToggleBgm);
    dom.btnStageBgm.addEventListener('click', handleToggleBgm);
    dom.btnGridNextTrack.addEventListener('click', handleNextTrack);
    dom.btnStageNextTrack.addEventListener('click', handleNextTrack);
    dom.btnCustomBgm.addEventListener('click', () => {
        unlockAudio();
        dom.bgmFileInput.click();
    });
    dom.bgmFileInput.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        appState.bgmAutoStarted = true;
        appState.bgmUserPaused = false;
        const ok = await loadCustomBgmFile(file);
        if (ok) {
            syncBgmUI();
            showToast('🎵', `已载入本地 BGM：${file.name}`, 2400);
        }
        e.target.value = '';
    });

    // 摄像头
    dom.btnGridCam.addEventListener('click', toggleCamera);
    dom.btnStageCam.addEventListener('click', toggleCamera);
    dom.btnMonitorEnable.addEventListener('click', toggleCamera);

    // 隐藏界面 & 全屏显示（顶栏 + 底部 + 恢复浮标）
    dom.btnGridHideUi.addEventListener('click', () => setUiHidden(!appState.uiHidden));
    dom.btnStageHideUi.addEventListener('click', () => setUiHidden(!appState.uiHidden));
    dom.btnRestoreUi.addEventListener('click', () => setUiHidden(false));

    dom.btnGridFullscreen.addEventListener('click', toggleFullscreen);
    dom.btnStageFullscreen.addEventListener('click', toggleFullscreen);
    dom.btnRestoreFs.addEventListener('click', toggleFullscreen);

    // 隐藏界面模式下，双击画布任意处即可丝滑恢复界面
    dom.canvas.addEventListener('pointerup', () => {
        if (!appState.uiHidden || appState.view !== 'stage') return;
        const now = performance.now();
        if (now - appState.lastCanvasTapTime < 340) {
            setUiHidden(false);
            appState.lastCanvasTapTime = 0;
        } else {
            appState.lastCanvasTapTime = now;
        }
    });

    // 静音 & 双码弹窗
    dom.btnStageMute.addEventListener('click', syncMuteUI);
    dom.btnGridQr.addEventListener('click', openQrModal);
    dom.btnStageQr.addEventListener('click', openQrModal);
    dom.btnCloseQr.addEventListener('click', closeQrModal);
    dom.btnCopyWechat.addEventListener('click', copyWechatId);
    dom.qrModal.addEventListener('click', (e) => {
        if (e.target === dom.qrModal) closeQrModal();
    });

    // 返回九宫格 / 关闭祝福卡 / 锁定倒计时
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

    // 舞台态任意操作自动刷新闲置计时
    for (const evt of ['pointerdown', 'touchstart', 'wheel']) {
        window.addEventListener(
            evt,
            () => {
                if (appState.view === 'stage') resetIdleTimer();
            },
            { passive: true }
        );
    }

    // 快捷键支持（H 隐藏界面 / F 全屏 / M 切歌 / 1-6 手势 / Esc 返回）
    window.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            if (!dom.qrModal.hidden) closeQrModal();
            else if (!dom.greetingCard.hidden) hideGreetingCard();
            else if (appState.uiHidden) setUiHidden(false);
            else if (appState.view === 'stage') backToGrid();
        } else if (e.key === 'h' || e.key === 'H') {
            setUiHidden(!appState.uiHidden);
        } else if (e.key === 'f' || e.key === 'F') {
            toggleFullscreen();
        } else if (e.key === 'm' || e.key === 'M') {
            handleNextTrack();
        } else if (appState.view === 'stage' && dom.qrModal.hidden) {
            if (e.key === '1') triggerGestureAction('open', 'touch');
            if (e.key === '2') triggerGestureAction('fist', 'touch');
            if (e.key === '3') triggerGestureAction('vsign', 'touch');
            if (e.key === '4') triggerGestureAction('back', 'touch');
            if (e.key === '5') triggerGestureAction('pinch', 'touch');
            if (e.key === '6') triggerGestureAction('swipe', 'touch');
        }
    });

    window.NOEL_SHOWCASE = {
        enterStage,
        backToGrid,
        selectStageTheme,
        triggerGestureAction,
        setUiHidden,
        toggleFullscreen,
        nextTrack: handleNextTrack,
        toggleBgm: handleToggleBgm,
        openQrModal,
        closeQrModal,
        getState: () => ({ ...appState, bgm: getBgmState(), engine: engine?.getStageState() }),
    };

    startIdleTicker();
}

boot();
