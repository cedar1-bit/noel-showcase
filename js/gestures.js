/**
 * 离线同源 MediaPipe 6 大手势交互引擎
 * 专为 GitHub Pages 子路径部署与 iPadOS Safari 线下摆摊常驻展台优化：
 *   1. 100% 相对路径离线加载本地 MediaPipe bundle / WASM / hand_landmarker.task（零外链、零根路径硬编码）
 *   2. 自动 SIMD → No-SIMD 降级、GPU → CPU 降级与超时保护
 *   3. iPadOS Safari 前置摄像头自动容错降级 + setActive(active) 九宫格待命不释放流/模型，进入舞台 0 延迟恢复全速推理
 *   4. 6 大手势防抖 4 帧精准识别：open / fist / vsign / back / pinch / swipe
 *   5. 21 点霓虹手部骨骼与掌心光环实时镜像绘制（overlayCanvas）
 */

const VENDOR_BASE = new URL('../vendor/', import.meta.url).href;
const BUNDLE_URL = VENDOR_BASE + 'mediapipe/vision_bundle.js';
const WASM_PATH = VENDOR_BASE + 'mediapipe/wasm';
const MODEL_PATH = VENDOR_BASE + 'hand_landmarker.task';

const IS_IPAD_OR_MOBILE = (() => {
    if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
    const ua = navigator.userAgent || '';
    const isIpadDesktopUA = /Macintosh/i.test(ua) && (navigator.maxTouchPoints || 0) > 1;
    const isMobileUA = /Android|iPhone|iPad|iPod|HarmonyOS|Mobile/i.test(ua);
    const isCoarse = Boolean(
        window.matchMedia && window.matchMedia('(hover: none) and (pointer: coarse)').matches
    );
    return isIpadDesktopUA || isMobileUA || isCoarse;
})();

const IS_ANDROID_OR_WECHAT =
    typeof navigator !== 'undefined' &&
    /Android|MicroMessenger|WeChat|MQQBrowser|TBS|XWeb/i.test(navigator.userAgent || '');

const GESTURE_THRESHOLDS = {
    minHandSize: 0.025,
    fingerExtRatio: 1.12,
    openExtensionRatio: 1.72,
    backExtensionRatio: 1.55,
    fistExtensionRatio: 1.48,
    vSpreadThreshold: 0.34,
    pinchRatio: 0.36,
    crossZThreshold: 0.0025,
    debounceFrames: 4,
    noHandResetFrames: 5,
    swipeMinDeltaX: 0.055,
    swipeVelocityThreshold: 1.65,
    swipeCooldownMs: 550,
};

const CAM_STATE_LABELS = {
    idle: '等待开启摄像头手势',
    requesting: '正在连接前置摄像头…',
    'loading-model': '摄像头已开启 · 正在加载离线手势模型…',
    live: '摄像头已连接 · 张掌展星环 / 握拳聚树',
    standby: '摄像头待命中 · 点选圣诞树立即启用手势',
    denied: '请允许浏览器使用摄像头权限以开启手势交互',
    busy: '摄像头正被其他应用占用，4 秒后自动重试',
    'no-device': '未检测到可用摄像头，请检查设备与浏览器权限',
    ended: '摄像头连接已中断，请点击重新开启',
    error: '手势引擎启动异常，请点击重试或使用触控交互',
};

const GESTURE_LABELS = {
    open: '张开手掌 · 星环展开',
    fist: '握紧拳头 · 聚拢圣诞树',
    vsign: '比个耶 · 圣诞祝福贺卡',
    back: '翻转手背 · 涡轮加速旋转',
    pinch: '双指捏合 · 聚焦纪念卡',
    swipe: '左右挥手 · 切换纪念卡',
};

const HAND_CONNECTIONS = [
    [0, 1], [1, 2], [2, 3], [3, 4],
    [0, 5], [5, 6], [6, 7], [7, 8],
    [0, 9], [9, 10], [10, 11], [11, 12],
    [0, 13], [13, 14], [14, 15], [15, 16],
    [0, 17], [17, 18], [18, 19], [19, 20],
    [5, 9], [9, 13], [13, 17],
];

const FINGERTIP_SET = new Set([4, 8, 12, 16, 20]);

const GESTURE_PALETTES = {
    open: {
        stroke: '#38f2ff',
        glow: 'rgba(56, 242, 255, 0.92)',
        core: '#ebffff',
        ring: 'rgba(56, 242, 255, 0.52)',
        haloInner: 'rgba(56, 242, 255, 0.34)',
    },
    fist: {
        stroke: '#ffd166',
        glow: 'rgba(255, 209, 102, 0.92)',
        core: '#fff9e0',
        ring: 'rgba(255, 198, 77, 0.56)',
        haloInner: 'rgba(255, 209, 102, 0.36)',
    },
    vsign: {
        stroke: '#ff8cc6',
        glow: 'rgba(255, 170, 198, 0.94)',
        core: '#fff2db',
        ring: 'rgba(255, 195, 140, 0.58)',
        haloInner: 'rgba(255, 140, 198, 0.36)',
    },
    pinch: {
        stroke: '#c084fc',
        glow: 'rgba(192, 132, 252, 0.92)',
        core: '#f5ebff',
        ring: 'rgba(192, 132, 252, 0.54)',
        haloInner: 'rgba(192, 132, 252, 0.34)',
    },
    back: {
        stroke: '#34f5b5',
        glow: 'rgba(52, 245, 181, 0.92)',
        core: '#e6fff7',
        ring: 'rgba(52, 245, 181, 0.54)',
        haloInner: 'rgba(52, 245, 181, 0.35)',
    },
    swipe: {
        stroke: '#7df9ff',
        glow: 'rgba(125, 249, 255, 0.95)',
        core: '#ffffff',
        ring: 'rgba(255, 224, 130, 0.62)',
        haloInner: 'rgba(125, 249, 255, 0.38)',
    },
    none: {
        stroke: '#80e5ff',
        glow: 'rgba(128, 229, 255, 0.72)',
        core: '#f4fdff',
        ring: 'rgba(128, 229, 255, 0.34)',
        haloInner: 'rgba(128, 229, 255, 0.22)',
    },
};

// 模块级单实例模型缓存：iPad 摆摊切换展品或重连摄像头时 0 延迟复用，避免重复加载 7.8MB 模型
let cachedLandmarker = null;
let cachedModelPromise = null;

function withTimeout(promise, ms, label) {
    let timer = null;
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label}_TIMEOUT`)), ms);
    });
    return Promise.race([promise, timeout]).finally(() => {
        if (timer !== null) clearTimeout(timer);
    });
}

function getNoSimdVision() {
    return {
        wasmLoaderPath: `${WASM_PATH}/vision_wasm_nosimd_internal.js`,
        wasmBinaryPath: `${WASM_PATH}/vision_wasm_nosimd_internal.wasm`,
    };
}

async function createLandmarkerWithWasm(HandLandmarker, vision, preferCpuFirst) {
    const makeOpts = (delegate) => ({
        baseOptions: {
            modelAssetPath: MODEL_PATH,
            delegate,
        },
        runningMode: 'VIDEO',
        numHands: 1,
    });

    const order = preferCpuFirst ? ['CPU', 'GPU'] : ['GPU', 'CPU'];
    let lastErr = null;
    for (const delegate of order) {
        try {
            return await withTimeout(
                HandLandmarker.createFromOptions(vision, makeOpts(delegate)),
                35000,
                `MODEL_${delegate}`
            );
        } catch (err) {
            lastErr = err;
            console.warn(`[NoelShowcase] MediaPipe ${delegate} 推理初始化失败，尝试自动回落`, err);
        }
    }
    throw lastErr || new Error('MODEL_INIT_FAILED');
}

async function ensureModelLoaded(onStage) {
    if (cachedLandmarker) return cachedLandmarker;
    if (cachedModelPromise) return cachedModelPromise;

    cachedModelPromise = (async () => {
        onStage?.('载入离线识别模块…');
        const mod = await withTimeout(import(BUNDLE_URL), 20000, 'BUNDLE_IMPORT');
        const { FilesetResolver, HandLandmarker } = mod;

        onStage?.('初始化本地 WASM 引擎…');
        let vision;
        try {
            vision = await withTimeout(
                FilesetResolver.forVisionTasks(WASM_PATH),
                20000,
                'WASM_RESOLVE'
            );
        } catch (wasmErr) {
            console.warn('[NoelShowcase] 标准 SIMD WASM 解析失败，回落 No-SIMD 引擎', wasmErr);
            vision = getNoSimdVision();
        }

        onStage?.('加载 21 点手部模型…');
        try {
            cachedLandmarker = await createLandmarkerWithWasm(
                HandLandmarker,
                vision,
                IS_ANDROID_OR_WECHAT
            );
            return cachedLandmarker;
        } catch (firstErr) {
            const noSimdVision = getNoSimdVision();
            if (vision.wasmBinaryPath !== noSimdVision.wasmBinaryPath) {
                console.warn('[NoelShowcase] 回落 No-SIMD WASM 重试加载模型', firstErr);
                cachedLandmarker = await createLandmarkerWithWasm(
                    HandLandmarker,
                    noSimdVision,
                    true
                );
                return cachedLandmarker;
            }
            throw firstErr;
        }
    })();

    try {
        return await cachedModelPromise;
    } catch (err) {
        cachedModelPromise = null;
        throw err;
    }
}

function waitForVideoReady(videoEl, timeoutMs = 4000) {
    if (videoEl.readyState >= 2 && videoEl.videoWidth > 0) {
        return Promise.resolve();
    }
    return new Promise((resolve) => {
        let settled = false;
        const done = () => {
            if (settled) return;
            settled = true;
            videoEl.removeEventListener('loadeddata', done);
            videoEl.removeEventListener('loadedmetadata', done);
            videoEl.removeEventListener('canplay', done);
            clearTimeout(timer);
            resolve();
        };
        const timer = setTimeout(done, timeoutMs);
        videoEl.addEventListener('loadeddata', done, { once: true });
        videoEl.addEventListener('loadedmetadata', done, { once: true });
        videoEl.addEventListener('canplay', done, { once: true });
    });
}

function dist2D(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y);
}

function classifyGesture(lm, handednessLabel) {
    const wrist = lm[0];
    const indexMCP = lm[5];
    const middleMCP = lm[9];
    const pinkyMCP = lm[17];

    const handSize = dist2D(wrist, middleMCP);
    if (handSize < GESTURE_THRESHOLDS.minHandSize) {
        return {
            gesture: 'none',
            handSize,
            extRatio: 0,
            pinchRatio: 9,
            vSpread: 0,
            isBack: false,
        };
    }

    const tips = [lm[8], lm[12], lm[16], lm[20]];
    const pips = [lm[6], lm[10], lm[14], lm[18]];
    const extended = tips.map(
        (tip, i) => dist2D(tip, wrist) > dist2D(pips[i], wrist) * GESTURE_THRESHOLDS.fingerExtRatio
    );
    const [indexUp, middleUp, ringUp, pinkyUp] = extended;
    const allFourUp = indexUp && middleUp && ringUp && pinkyUp;

    const avgTipDist = tips.reduce((acc, tip) => acc + dist2D(tip, wrist), 0) / 4;
    const extRatio = avgTipDist / handSize;
    const pinchRatio = dist2D(lm[4], lm[8]) / handSize;
    const vSpread = dist2D(lm[8], lm[12]) / handSize;

    const v1x = indexMCP.x - wrist.x;
    const v1y = indexMCP.y - wrist.y;
    const v2x = pinkyMCP.x - wrist.x;
    const v2y = pinkyMCP.y - wrist.y;
    const crossZ = v1x * v2y - v1y * v2x;
    const isRight = handednessLabel === 'Right';
    const isBack = isRight
        ? crossZ < -GESTURE_THRESHOLDS.crossZThreshold
        : crossZ > GESTURE_THRESHOLDS.crossZThreshold;

    let gesture = 'none';
    if (indexUp && middleUp && !ringUp && !pinkyUp && vSpread > GESTURE_THRESHOLDS.vSpreadThreshold) {
        gesture = 'vsign';
    } else if (extRatio < GESTURE_THRESHOLDS.fistExtensionRatio && !indexUp && !middleUp) {
        gesture = 'fist';
    } else if (pinchRatio < GESTURE_THRESHOLDS.pinchRatio) {
        gesture = 'pinch';
    } else if (allFourUp && isBack && extRatio > GESTURE_THRESHOLDS.backExtensionRatio) {
        gesture = 'back';
    } else if (allFourUp && extRatio > GESTURE_THRESHOLDS.openExtensionRatio && !isBack) {
        gesture = 'open';
    }

    return { gesture, handSize, extRatio, pinchRatio, vSpread, isBack };
}

export class GestureEngine {
    /**
     * @param {Object} options
     * @param {HTMLVideoElement} [options.videoEl] - 摄像头视频元素
     * @param {HTMLCanvasElement} [options.overlayCanvas] - 21点霓虹骨骼叠加画布
     * @param {(statusText: string) => void} [options.onStatus] - 中文状态文案回调
     * @param {(stateObj: { on: boolean, state: string, canRetry: boolean, active: boolean }) => void} [options.onCameraState] - 摄像头状态机回调
     * @param {(gesture: string, info?: Object) => void} [options.onGesture] - 确认手势切换回调（含 'open'|'fist'|'vsign'|'back'|'pinch'|'swipe'|'none'）
     * @param {(x: number, y: number, detected: boolean) => void} [options.onHandMove] - 掌心镜像归一化坐标 [-1, 1] 回调
     * @param {(delta: number) => void} [options.onSwipe] - 左右挥手回调（右挥 +1，左挥 -1）
     */
    constructor({
        videoEl = null,
        overlayCanvas = null,
        onStatus = null,
        onCameraState = null,
        onGesture = null,
        onHandMove = null,
        onSwipe = null,
    } = {}) {
        this._videoEl = videoEl;
        this._overlayCanvas = overlayCanvas;
        this._overlayCtx = overlayCanvas ? overlayCanvas.getContext('2d') : null;

        this._onStatus = typeof onStatus === 'function' ? onStatus : () => {};
        this._onCameraState = typeof onCameraState === 'function' ? onCameraState : () => {};
        this._onGesture = typeof onGesture === 'function' ? onGesture : () => {};
        this._onHandMove = typeof onHandMove === 'function' ? onHandMove : () => {};
        this._onSwipe = typeof onSwipe === 'function' ? onSwipe : () => {};

        this._landmarker = cachedLandmarker;
        this._stream = null;
        this._running = false;
        this._active = true;
        this._starting = false;
        this._startPromise = null;
        this._camState = 'idle';

        this._rafId = null;
        this._busyRetryTimer = null;
        this._lastVideoTime = -1;
        this._lastDetectMs = 0;
        this._consecutiveErrors = 0;

        // 防抖与状态追踪
        this._candidateGesture = 'none';
        this._candidateFrames = 0;
        this._confirmedGesture = 'none';
        this._noHandFrames = 0;
        this._handDetected = false;

        // 挥手速度跟踪
        this._prevPalmX = null;
        this._prevPalmTime = 0;
        this._lastSwipeTime = 0;
        this._swipeVisualUntil = 0;

        // 移动端/iPad 限频 ~22fps (45ms)，桌面 ~30fps (33ms)
        this._minIntervalMs = IS_IPAD_OR_MOBILE ? 45 : 33;

        if (this._videoEl) {
            this._configureVideoEl(this._videoEl);
        }

        this._onVisibilityChange = this._handleVisibilityChange.bind(this);
        if (typeof document !== 'undefined') {
            document.addEventListener('visibilitychange', this._onVisibilityChange);
        }
    }

    _configureVideoEl(videoEl) {
        videoEl.playsInline = true;
        videoEl.muted = true;
        videoEl.autoplay = true;
        videoEl.setAttribute('playsinline', '');
        videoEl.setAttribute('webkit-playsinline', '');
        videoEl.setAttribute('x5-playsinline', 'true');
        videoEl.setAttribute('x5-video-player-type', 'h5-page');
        videoEl.setAttribute('x5-video-player-fullscreen', 'false');
    }

    _hasLiveTrack() {
        if (!this._stream) return false;
        const tracks = this._stream.getVideoTracks();
        return tracks.length > 0 && tracks.some((t) => t.readyState === 'live');
    }

    _emitState(nextState, extraText = '') {
        this._camState = nextState;
        let labelKey = nextState;
        if (nextState === 'live' && !this._active) {
            labelKey = 'standby';
        }
        const base = CAM_STATE_LABELS[labelKey] || nextState;
        this._onStatus(extraText ? `${base}（${extraText}）` : base);
        this._onCameraState({
            on: nextState === 'live' || nextState === 'loading-model',
            state: nextState,
            canRetry: ['denied', 'busy', 'ended', 'error'].includes(nextState),
            active: this._active,
        });
    }

    _resetTracking({ notifyLoss = false } = {}) {
        const hadHand = this._handDetected;
        const hadGesture = this._confirmedGesture !== 'none';
        this._candidateGesture = 'none';
        this._candidateFrames = 0;
        this._confirmedGesture = 'none';
        this._noHandFrames = 0;
        this._handDetected = false;
        this._prevPalmX = null;
        this._prevPalmTime = 0;
        this._swipeVisualUntil = 0;

        if (notifyLoss) {
            if (hadHand) this._onHandMove(0, 0, false);
            if (hadGesture) this._onGesture('none', { detected: false });
        }
    }

    _clearOverlay() {
        if (!this._overlayCanvas || !this._overlayCtx) return;
        this._overlayCtx.clearRect(0, 0, this._overlayCanvas.width, this._overlayCanvas.height);
    }

    _cancelLoop() {
        if (this._rafId !== null) {
            cancelAnimationFrame(this._rafId);
            this._rafId = null;
        }
    }

    _scheduleLoop() {
        if (!this._running || !this._active || this._rafId !== null) return;
        if (typeof document !== 'undefined' && document.hidden) return;
        this._rafId = requestAnimationFrame(this._tick.bind(this));
    }

    _stopStreamOnly() {
        if (this._stream) {
            const oldStream = this._stream;
            this._stream = null;
            oldStream.getTracks().forEach((track) => {
                try {
                    track.stop();
                } catch {
                    // ignore
                }
            });
        }
        if (this._videoEl) {
            this._videoEl.srcObject = null;
        }
    }

    _handleVisibilityChange() {
        if (typeof document === 'undefined') return;
        if (document.hidden) {
            if (this._running && !this._starting) {
                this._cancelLoop();
                this._clearOverlay();
                this._resetTracking({ notifyLoss: true });
                this._onStatus('页面已切至后台，手势识别已暂停');
            }
            return;
        }

        // 页面切回前台：检查常驻摄像头流是否依然存活
        if (!this._running) return;
        if (!this._hasLiveTrack()) {
            this._running = false;
            this._cancelLoop();
            this._clearOverlay();
            this._resetTracking({ notifyLoss: true });
            this._stopStreamOnly();
            this._emitState('ended', '切回前台后摄像头已释放');
            return;
        }

        if (this._videoEl && this._videoEl.paused) {
            this._videoEl.play().catch(() => {});
        }
        this._lastVideoTime = -1;
        this._lastDetectMs = 0;

        if (this._active) {
            this._emitState('live');
            this._scheduleLoop();
        } else {
            this._emitState('live');
        }
    }

    /**
     * 后台静默预加载本地 MediaPipe WASM 与手部模型（不触发摄像头权限弹窗）
     */
    preload() {
        return ensureModelLoaded()
            .then((lm) => {
                this._landmarker = lm;
                return true;
            })
            .catch((err) => {
                console.warn('[NoelShowcase] 手势模型后台预加载失败，将在开启摄像头时重试', err);
                return false;
            });
    }

    /**
     * 启动前置摄像头并加载手势模型；如已在常驻运行则直接复用
     */
    async start() {
        if (this._running && this._hasLiveTrack() && this._landmarker) {
            if (this._videoEl && this._videoEl.paused) {
                await this._videoEl.play().catch(() => {});
            }
            this._emitState('live');
            if (this._active) {
                this._scheduleLoop();
            }
            return true;
        }

        if (this._starting && this._startPromise) {
            return this._startPromise;
        }

        if (!this._videoEl) {
            this._emitState('error', '缺少视频容器元素');
            return false;
        }

        if (
            typeof window !== 'undefined' &&
            (window.location.protocol === 'file:' || !window.isSecureContext)
        ) {
            this._emitState('denied', '请通过 HTTPS 或 localhost 访问以启用摄像头');
            return false;
        }

        if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
            this._emitState('no-device', '当前浏览器不支持摄像头接口，请使用 Safari 或 Chrome');
            return false;
        }

        this._starting = true;
        if (this._busyRetryTimer !== null) {
            clearTimeout(this._busyRetryTimer);
            this._busyRetryTimer = null;
        }

        this._startPromise = this._performStart().finally(() => {
            this._starting = false;
            this._startPromise = null;
        });

        return this._startPromise;
    }

    async _performStart() {
        let phase = 'camera';
        try {
            this._cancelLoop();
            this._clearOverlay();
            this._resetTracking();
            this._stopStreamOnly();
            this._emitState('requesting');
            this._configureVideoEl(this._videoEl);

            const constraintAttempts = [
                {
                    video: {
                        facingMode: { ideal: 'user' },
                        width: { ideal: 640 },
                        height: { ideal: 480 },
                    },
                    audio: false,
                },
                {
                    video: { facingMode: 'user' },
                    audio: false,
                },
                {
                    video: true,
                    audio: false,
                },
            ];

            let stream = null;
            let lastCamErr = null;
            for (const constraints of constraintAttempts) {
                try {
                    stream = await navigator.mediaDevices.getUserMedia(constraints);
                    break;
                } catch (err) {
                    lastCamErr = err;
                    if (['NotAllowedError', 'SecurityError', 'PermissionDeniedError'].includes(err?.name)) {
                        throw err;
                    }
                }
            }
            if (!stream) {
                throw lastCamErr || new Error('CAMERA_UNAVAILABLE');
            }

            this._stream = stream;
            this._videoEl.srcObject = stream;
            await this._videoEl.play().catch(() => {});
            await waitForVideoReady(this._videoEl);

            const videoTrack = stream.getVideoTracks()[0];
            if (videoTrack) {
                videoTrack.addEventListener('ended', () => {
                    // 仅处理当前活跃流的意外断开，忽略 stop() 主动关闭的旧流
                    if (this._stream !== stream) return;
                    this._running = false;
                    this._cancelLoop();
                    this._clearOverlay();
                    this._resetTracking({ notifyLoss: true });
                    this._stream = null;
                    if (this._videoEl) this._videoEl.srcObject = null;
                    this._emitState('ended');
                });
            }

            phase = 'model';
            this._emitState('loading-model');
            this._landmarker = await ensureModelLoaded((stageText) => {
                if (this._camState === 'loading-model') {
                    this._onStatus(`摄像头已开启 · ${stageText}`);
                }
            });

            // 模型加载期间如果已被 stop() 或流已断开，安全退出
            if (!this._stream || !this._hasLiveTrack()) {
                this.stop();
                return false;
            }

            this._running = true;
            this._consecutiveErrors = 0;
            this._lastVideoTime = -1;
            this._lastDetectMs = 0;
            this._emitState('live');

            if (this._active) {
                this._scheduleLoop();
            }
            return true;
        } catch (err) {
            this._running = false;
            this._cancelLoop();
            this._clearOverlay();

            const name = err?.name || '';
            const msg = err?.message || '';
            if (phase === 'model') {
                const detail = msg.includes('TIMEOUT')
                    ? '离线模型初始化超时，请点击重试'
                    : msg.includes('MIME') || msg.includes('Failed to fetch')
                      ? '本地模型资源加载受阻，请刷新重试'
                      : '手势模型初始化失败，请点击重试';
                this._emitState('error', detail);
            } else {
                this._stopStreamOnly();
                if (['NotAllowedError', 'SecurityError', 'PermissionDeniedError'].includes(name)) {
                    this._emitState('denied');
                } else if (['NotReadableError', 'TrackStartError', 'AbortError'].includes(name)) {
                    this._emitState('busy');
                    this._busyRetryTimer = setTimeout(() => {
                        this._busyRetryTimer = null;
                        if (this._camState === 'busy') {
                            this.start();
                        }
                    }, 4000);
                } else if (['NotFoundError', 'DevicesNotFoundError', 'OverconstrainedError'].includes(name)) {
                    this._emitState('no-device');
                } else {
                    this._emitState('error', name || '请重试或检查 Safari 摄像头权限');
                }
            }
            console.warn('[NoelShowcase] 摄像头手势启动失败', { phase, name, msg, err });
            return false;
        }
    }

    /**
     * 完全停止摄像头流与推理循环（保留内存中的模型缓存以备下次秒启）
     */
    stop() {
        this._running = false;
        this._cancelLoop();
        if (this._busyRetryTimer !== null) {
            clearTimeout(this._busyRetryTimer);
            this._busyRetryTimer = null;
        }
        this._clearOverlay();
        this._resetTracking({ notifyLoss: true });
        this._stopStreamOnly();
        this._emitState('idle');
    }

    /**
     * 切换推理激活状态：
     * - active = false（九宫格待命态）：保持摄像头流与 HandLandmarker 常驻不销毁，仅暂停逐帧推理并清空骨骼画布，省电省 GPU
     * - active = true（舞台交互态）：0 延迟立刻全速恢复推理
     */
    setActive(active) {
        const nextActive = Boolean(active);
        if (this._active === nextActive) {
            if (nextActive && this._running && this._rafId === null) {
                this._scheduleLoop();
            }
            return;
        }

        this._active = nextActive;

        if (!nextActive) {
            this._cancelLoop();
            this._clearOverlay();
            this._resetTracking({ notifyLoss: true });
            if (this._running) {
                this._emitState('live');
            }
            return;
        }

        // 重新激活：0 延迟恢复全速推理
        this._lastVideoTime = -1;
        this._lastDetectMs = 0;
        this._resetTracking();

        if (!this._running) return;

        if (!this._hasLiveTrack()) {
            this._running = false;
            this._stopStreamOnly();
            this._emitState('ended');
            return;
        }

        if (this._videoEl && this._videoEl.paused) {
            this._videoEl.play().catch(() => {});
        }
        this._emitState('live');
        this._scheduleLoop();
    }

    /**
     * 返回摄像头流与手势引擎当前是否处于在线运行/待命状态
     */
    isRunning() {
        return Boolean(this._running && this._hasLiveTrack());
    }

    _tick() {
        this._rafId = null;
        if (!this._running || !this._active) return;
        if (typeof document !== 'undefined' && document.hidden) return;

        this._rafId = requestAnimationFrame(this._tick.bind(this));

        const vid = this._videoEl;
        if (
            !this._landmarker ||
            !vid ||
            vid.readyState < 2 ||
            !vid.videoWidth ||
            vid.currentTime === this._lastVideoTime
        ) {
            return;
        }

        const now = performance.now();
        if (now - this._lastDetectMs < this._minIntervalMs) {
            return;
        }

        this._lastDetectMs = now;
        this._lastVideoTime = vid.currentTime;

        try {
            const result = this._landmarker.detectForVideo(vid, now);
            this._processResult(result, now);
            this._consecutiveErrors = 0;
        } catch (err) {
            if (++this._consecutiveErrors >= 30) {
                console.warn('[NoelShowcase] 连续推理异常，自动降级为触控模式', err);
                this.stop();
                this._emitState('error', '识别帧异常，已切回触控模式');
            }
        }
    }

    _processResult(result, now) {
        const landmarks = result?.landmarks?.[0];
        if (!landmarks || landmarks.length < 21) {
            this._clearOverlay();
            this._prevPalmX = null;
            this._prevPalmTime = 0;
            this._candidateGesture = 'none';
            this._candidateFrames = 0;
            this._noHandFrames++;

            if (this._noHandFrames >= GESTURE_THRESHOLDS.noHandResetFrames) {
                const hadAny = this._handDetected || this._confirmedGesture !== 'none';
                this._handDetected = false;
                if (this._confirmedGesture !== 'none') {
                    this._confirmedGesture = 'none';
                    this._onGesture('none', { detected: false });
                }
                if (hadAny) {
                    this._onHandMove(0, 0, false);
                    this._onStatus('等待手势（建议距镜头 25–45cm）');
                }
            }
            return;
        }

        const handedness = result.handednesses?.[0]?.[0]?.categoryName || 'Right';
        const info = classifyGesture(landmarks, handedness);

        if (info.handSize < GESTURE_THRESHOLDS.minHandSize) {
            this._clearOverlay();
            this._prevPalmX = null;
            this._prevPalmTime = 0;
            if (this._handDetected) {
                this._handDetected = false;
                this._onHandMove(0, 0, false);
            }
            return;
        }

        this._noHandFrames = 0;
        this._handDetected = true;

        // 镜像归一化掌心坐标：左为 -1，右为 +1；上为 -1，下为 +1
        const palmX = -(landmarks[9].x - 0.5) * 2;
        const palmY = (landmarks[9].y - 0.5) * 2;
        this._onHandMove(palmX, palmY, true);

        // 1. 快速左右挥手检测（在张手或移动过渡中响应，冷却 > 550ms）
        let triggeredSwipe = false;
        if (
            this._prevPalmX !== null &&
            (info.gesture === 'open' || info.gesture === 'none') &&
            now - this._lastSwipeTime > GESTURE_THRESHOLDS.swipeCooldownMs
        ) {
            const dtSec = Math.max(0.016, Math.min(0.2, (now - this._prevPalmTime) / 1000));
            const dx = palmX - this._prevPalmX;
            const velX = dx / dtSec;
            if (
                Math.abs(dx) > GESTURE_THRESHOLDS.swipeMinDeltaX &&
                Math.abs(velX) > GESTURE_THRESHOLDS.swipeVelocityThreshold
            ) {
                const delta = dx > 0 ? 1 : -1;
                this._lastSwipeTime = now;
                this._swipeVisualUntil = now + 520;
                triggeredSwipe = true;
                this._onStatus(`已识别：${GESTURE_LABELS.swipe}`);
                this._onSwipe(delta);
                this._onGesture('swipe', {
                    ...info,
                    gesture: 'swipe',
                    delta,
                    handedness,
                    detected: true,
                    label: GESTURE_LABELS.swipe,
                });
            }
        }
        this._prevPalmX = palmX;
        this._prevPalmTime = now;

        // 2. 其余 5 大静态手势 4 帧防抖确认
        if (!triggeredSwipe) {
            if (info.gesture === this._candidateGesture) {
                this._candidateFrames++;
            } else {
                this._candidateGesture = info.gesture;
                this._candidateFrames = 1;
            }

            if (
                this._candidateFrames >= GESTURE_THRESHOLDS.debounceFrames &&
                this._candidateGesture !== 'none'
            ) {
                if (this._confirmedGesture !== this._candidateGesture) {
                    this._confirmedGesture = this._candidateGesture;
                    const label = GESTURE_LABELS[this._confirmedGesture] || '识别中';
                    this._onStatus(`已识别：${label}`);
                    this._onGesture(this._confirmedGesture, {
                        ...info,
                        gesture: this._confirmedGesture,
                        handedness,
                        detected: true,
                        label,
                    });
                }
            }
        }

        // 3. 21 点霓虹手部骨骼与掌心光环实时镜像绘制
        const visualGesture =
            now < this._swipeVisualUntil
                ? 'swipe'
                : this._confirmedGesture !== 'none'
                  ? this._confirmedGesture
                  : info.gesture;
        this._drawSkeleton(landmarks, visualGesture, info.handSize, now);
    }

    _syncCanvasSize() {
        const canvas = this._overlayCanvas;
        if (!canvas) return null;
        const dpr = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 2);
        const cssW = canvas.clientWidth || this._videoEl?.videoWidth || 320;
        const cssH = canvas.clientHeight || this._videoEl?.videoHeight || 240;
        const targetW = Math.max(1, Math.round(cssW * dpr));
        const targetH = Math.max(1, Math.round(cssH * dpr));

        if (canvas.width !== targetW || canvas.height !== targetH) {
            canvas.width = targetW;
            canvas.height = targetH;
        }
        return { w: targetW, h: targetH, dpr };
    }

    _drawSkeleton(landmarks, gesture, handSize, now) {
        const ctx = this._overlayCtx;
        if (!ctx) return;

        const dims = this._syncCanvasSize();
        if (!dims) return;
        const { w, h, dpr } = dims;

        ctx.clearRect(0, 0, w, h);

        // 与 object-fit: cover 镜像视频完全对齐的坐标投影
        const vw = this._videoEl?.videoWidth || w;
        const vh = this._videoEl?.videoHeight || h;
        const vr = vw / Math.max(1, vh);
        const cr = w / Math.max(1, h);

        let drawW = w;
        let drawH = h;
        let offsetX = 0;
        let offsetY = 0;
        if (vr > cr) {
            drawH = h;
            drawW = h * vr;
            offsetX = (w - drawW) * 0.5;
        } else {
            drawW = w;
            drawH = w / vr;
            offsetY = (h - drawH) * 0.5;
        }

        const pts = new Array(21);
        for (let i = 0; i < 21; i++) {
            pts[i] = {
                x: offsetX + (1 - landmarks[i].x) * drawW,
                y: offsetY + landmarks[i].y * drawH,
            };
        }

        const palette = GESTURE_PALETTES[gesture] || GESTURE_PALETTES.none;
        const scale = Math.max(0.75, Math.min(1.5, (Math.min(w, h) / 260) * (dpr > 1 ? 0.85 : 1)));

        ctx.save();

        // 1. 掌心光环（取掌根与四指根重心，柔和呼吸脉冲）
        const palmCx = (pts[0].x + pts[5].x + pts[9].x + pts[13].x + pts[17].x) / 5;
        const palmCy = (pts[0].y + pts[5].y + pts[9].y + pts[13].y + pts[17].y) / 5;
        const handPx = handSize * Math.min(drawW, drawH);
        const pulse = 1 + 0.08 * Math.sin(now * 0.0065);
        const ringR = Math.max(14 * scale, Math.min(54 * scale, handPx * 0.44)) * pulse;

        const haloGrad = ctx.createRadialGradient(palmCx, palmCy, ringR * 0.1, palmCx, palmCy, ringR * 1.65);
        haloGrad.addColorStop(0, palette.haloInner);
        haloGrad.addColorStop(0.6, 'rgba(255, 255, 255, 0.05)');
        haloGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = haloGrad;
        ctx.beginPath();
        ctx.arc(palmCx, palmCy, ringR * 1.65, 0, Math.PI * 2);
        ctx.fill();

        // 外环虚线旋转光圈
        ctx.save();
        ctx.translate(palmCx, palmCy);
        ctx.rotate((now * 0.0012) % (Math.PI * 2));
        ctx.strokeStyle = palette.ring;
        ctx.lineWidth = 1.6 * scale;
        ctx.shadowColor = palette.glow;
        ctx.shadowBlur = 10 * scale;
        ctx.setLineDash([6 * scale, 5 * scale]);
        ctx.beginPath();
        ctx.arc(0, 0, ringR, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();

        // 内环实线光环
        ctx.strokeStyle = palette.stroke;
        ctx.lineWidth = 1.1 * scale;
        ctx.globalAlpha = 0.72;
        ctx.beginPath();
        ctx.arc(palmCx, palmCy, ringR * 0.56, 0, Math.PI * 2);
        ctx.stroke();
        ctx.globalAlpha = 1;

        // 2. 霓虹骨骼连线
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = palette.stroke;
        ctx.lineWidth = 2.4 * scale;
        ctx.shadowColor = palette.glow;
        ctx.shadowBlur = 12 * scale;
        ctx.beginPath();
        for (let i = 0; i < HAND_CONNECTIONS.length; i++) {
            const [a, b] = HAND_CONNECTIONS[i];
            ctx.moveTo(pts[a].x, pts[a].y);
            ctx.lineTo(pts[b].x, pts[b].y);
        }
        ctx.stroke();

        // 捏合手势时在拇指与食指指尖之间绘制高光能量点
        if (gesture === 'pinch') {
            const mx = (pts[4].x + pts[8].x) * 0.5;
            const my = (pts[4].y + pts[8].y) * 0.5;
            ctx.fillStyle = palette.core;
            ctx.shadowColor = palette.glow;
            ctx.shadowBlur = 16 * scale;
            ctx.beginPath();
            ctx.arc(mx, my, 5.2 * scale, 0, Math.PI * 2);
            ctx.fill();
        }

        // 3. 21 个发光关键点（指尖略大且带白金核心）
        for (let i = 0; i < 21; i++) {
            const p = pts[i];
            const isTip = FINGERTIP_SET.has(i);
            const r = (isTip ? 4.2 : i === 0 ? 3.8 : 2.6) * scale;

            ctx.fillStyle = palette.stroke;
            ctx.shadowColor = palette.glow;
            ctx.shadowBlur = (isTip ? 14 : 8) * scale;
            ctx.beginPath();
            ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
            ctx.fill();

            ctx.fillStyle = palette.core;
            ctx.shadowBlur = 0;
            ctx.beginPath();
            ctx.arc(p.x, p.y, r * 0.48, 0, Math.PI * 2);
            ctx.fill();
        }

        ctx.restore();
    }
}
