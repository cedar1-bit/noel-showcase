/**
 * 原生 Web Audio API 圣诞八音盒与风铃反馈音效引擎（零外部音频文件，100% 离线）
 *   - 针对 iPadOS Safari 触控唤醒与展台外放场景优化：内置柔和动态限幅 + 温暖立体声微混响
 *   - 导出接口：unlockAudio() / playChime(type) / toggleMute() / isMuted()
 */

const MASTER_VOLUME = 0.62;
const MIN_CHIME_GAP_MS = 70;

let ctx = null;
let masterGain = null;
let dryBus = null;
let reverbBus = null;
let muted = false;
let unlocked = false;
const lastPlayedByType = new Map();

function midiToFreq(midi) {
    return 440 * Math.pow(2, (midi - 69) / 12);
}

function ensureContext() {
    if (typeof window === 'undefined') return null;
    if (!ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return null;
        ctx = new AudioCtx();

        // 柔和动态压缩防破音（iPad 扬声器多次连续触发手势时依旧清透）
        const compressor = ctx.createDynamicsCompressor();
        compressor.threshold.setValueAtTime(-16, ctx.currentTime);
        compressor.knee.setValueAtTime(18, ctx.currentTime);
        compressor.ratio.setValueAtTime(3.2, ctx.currentTime);
        compressor.attack.setValueAtTime(0.004, ctx.currentTime);
        compressor.release.setValueAtTime(0.18, ctx.currentTime);
        compressor.connect(ctx.destination);

        masterGain = ctx.createGain();
        masterGain.gain.setValueAtTime(muted ? 0.0001 : MASTER_VOLUME, ctx.currentTime);
        masterGain.connect(compressor);

        // 干声清透通道：保留八音盒晶莹泛音，滤除刺耳极高频毛刺
        dryBus = ctx.createBiquadFilter();
        dryBus.type = 'lowpass';
        dryBus.frequency.setValueAtTime(5200, ctx.currentTime);
        dryBus.Q.setValueAtTime(0.6, ctx.currentTime);
        dryBus.connect(masterGain);

        // 冬夜晶莹微混响通道（双延迟交错回声）
        const delayL = ctx.createDelay(1.0);
        delayL.delayTime.setValueAtTime(0.19, ctx.currentTime);
        const delayR = ctx.createDelay(1.0);
        delayR.delayTime.setValueAtTime(0.29, ctx.currentTime);

        const feedback = ctx.createGain();
        feedback.gain.setValueAtTime(0.24, ctx.currentTime);

        const wetFilter = ctx.createBiquadFilter();
        wetFilter.type = 'lowpass';
        wetFilter.frequency.setValueAtTime(2600, ctx.currentTime);

        const wetGain = ctx.createGain();
        wetGain.gain.setValueAtTime(0.28, ctx.currentTime);

        reverbBus = ctx.createGain();
        reverbBus.connect(delayL);
        reverbBus.connect(delayR);
        delayL.connect(wetFilter);
        delayR.connect(wetFilter);
        wetFilter.connect(feedback);
        feedback.connect(delayL);
        wetFilter.connect(wetGain);
        wetGain.connect(masterGain);
    }
    return ctx;
}

function playSilentUnlockPulse(audioCtx) {
    try {
        const buf = audioCtx.createBuffer(1, 1, 22050);
        const src = audioCtx.createBufferSource();
        src.buffer = buf;
        src.connect(audioCtx.destination);
        src.start(0);
    } catch {
        // ignore
    }
}

/**
 * 首次用户手势时调用：创建并恢复 AudioContext（兼容 iPadOS / iOS Safari）
 */
export function unlockAudio() {
    const audio = ensureContext();
    if (!audio) return false;

    if (audio.state === 'suspended') {
        audio.resume().catch(() => {});
    }
    if (!unlocked) {
        unlocked = true;
        playSilentUnlockPulse(audio);
    }
    return audio.state !== 'closed';
}

/**
 * 清透八音盒 / 钢片琴单音（基音 + 八度三角泛音 + 极短金属簧片光泽）
 */
function playMusicBoxNote(midi, { duration = 1.0, volume = 0.16, delay = 0, tine = 0.16 } = {}) {
    const audio = ensureContext();
    if (!audio || muted) return;

    const now = audio.currentTime + delay;
    const freq = midiToFreq(midi);

    const env = audio.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(volume, now + 0.012);
    env.gain.exponentialRampToValueAtTime(Math.max(0.0002, volume * 0.36), now + duration * 0.34);
    env.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    env.connect(dryBus);
    env.connect(reverbBus);

    // 主基音：温润正弦波
    const fund = audio.createOscillator();
    fund.type = 'sine';
    fund.frequency.setValueAtTime(freq, now);
    fund.connect(env);

    // 二倍泛音：柔和三角波模拟共鸣箱暖度
    const overtone = audio.createOscillator();
    const overGain = audio.createGain();
    overtone.type = 'triangle';
    overtone.frequency.setValueAtTime(freq * 2, now);
    overGain.gain.setValueAtTime(tine, now);
    overGain.gain.exponentialRampToValueAtTime(0.0008, now + Math.min(0.45, duration * 0.45));
    overtone.connect(overGain);
    overGain.connect(env);

    // 极短高频金属弹片清脆起音
    const ping = audio.createOscillator();
    const pingGain = audio.createGain();
    ping.type = 'sine';
    ping.frequency.setValueAtTime(freq * 3.01, now);
    pingGain.gain.setValueAtTime(tine * 0.45, now);
    pingGain.gain.exponentialRampToValueAtTime(0.0005, now + 0.075);
    ping.connect(pingGain);
    pingGain.connect(env);

    const stopAt = now + duration + 0.06;
    fund.start(now);
    overtone.start(now);
    ping.start(now);
    fund.stop(stopAt);
    overtone.stop(stopAt);
    ping.stop(now + 0.09);
}

/**
 * 轻盈竖琴 / 风铃拨弦音（带动态低通衰减包络）
 */
function playHarpNote(midi, { duration = 1.25, volume = 0.14, delay = 0 } = {}) {
    const audio = ensureContext();
    if (!audio || muted) return;

    const now = audio.currentTime + delay;
    const freq = midiToFreq(midi);

    const filter = audio.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.min(5800, freq * 6), now);
    filter.frequency.exponentialRampToValueAtTime(Math.max(700, freq * 1.8), now + duration * 0.7);

    const env = audio.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(volume, now + 0.015);
    env.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    const osc1 = audio.createOscillator();
    osc1.type = 'triangle';
    osc1.frequency.setValueAtTime(freq, now);

    const osc2 = audio.createOscillator();
    const osc2Gain = audio.createGain();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(freq * 2, now);
    osc2Gain.gain.setValueAtTime(0.22, now);

    osc1.connect(filter);
    osc2.connect(osc2Gain);
    osc2Gain.connect(filter);
    filter.connect(env);
    env.connect(dryBus);
    env.connect(reverbBus);

    const stopAt = now + duration + 0.06;
    osc1.start(now);
    osc2.start(now);
    osc1.stop(stopAt);
    osc2.stop(stopAt);
}

/**
 * 播放圣诞八音盒/风铃交互反馈音效
 * @param {'select' | 'expand' | 'compact' | 'greeting' | 'sparkle' | 'swipe'} type
 */
export function playChime(type = 'select') {
    if (muted) return;
    const audio = ensureContext();
    if (!audio) return;
    if (audio.state === 'suspended') {
        audio.resume().catch(() => {});
    }

    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const lastMs = lastPlayedByType.get(type) || 0;
    if (nowMs - lastMs < MIN_CHIME_GAP_MS) return;
    lastPlayedByType.set(type, nowMs);

    switch (type) {
        case 'select': {
            // 点选圣诞树：清脆明快的八音盒五度双音（G5 → D6）
            playMusicBoxNote(79, { duration: 0.65, volume: 0.16, delay: 0, tine: 0.2 });
            playMusicBoxNote(86, { duration: 0.92, volume: 0.18, delay: 0.068, tine: 0.22 });
            break;
        }
        case 'expand': {
            // 星环展开：上行竖琴琶音（Cmaj9 璀璨绽放）
            const notes = [60, 64, 67, 71, 74, 79, 84];
            notes.forEach((m, idx) => {
                playHarpNote(m, {
                    duration: 1.05 + idx * 0.11,
                    volume: 0.115 + idx * 0.008,
                    delay: idx * 0.044,
                });
            });
            break;
        }
        case 'compact': {
            // 握拳聚树：温暖下行和弦（星尘收拢回树冠）
            const notes = [79, 76, 72, 67, 60];
            notes.forEach((m, idx) => {
                playMusicBoxNote(m, {
                    duration: 0.95 + (idx === notes.length - 1 ? 0.45 : 0),
                    volume: idx === notes.length - 1 ? 0.15 : 0.115,
                    delay: idx * 0.046,
                    tine: 0.11,
                });
            });
            break;
        }
        case 'greeting': {
            // 比耶祝福：暖金钟琴大三和弦与高八度星光尾韵（C5-E5-G5-C6-E6-G6）
            const chord = [72, 76, 79, 84, 88, 91];
            chord.forEach((m, idx) => {
                playMusicBoxNote(m, {
                    duration: 1.75 + idx * 0.12,
                    volume: idx < 4 ? 0.135 : 0.1,
                    delay: idx * 0.068,
                    tine: 0.24,
                });
            });
            break;
        }
        case 'sparkle': {
            // 涡轮旋转：晶莹流转的星光铃音
            const notes = [84, 88, 91, 96, 91, 95];
            notes.forEach((m, idx) => {
                playMusicBoxNote(m, {
                    duration: 0.72 + idx * 0.08,
                    volume: 0.105,
                    delay: idx * 0.038,
                    tine: 0.26,
                });
            });
            break;
        }
        case 'swipe': {
            // 左右挥手切卡：轻柔清澈的风铃三音
            playMusicBoxNote(81, { duration: 0.52, volume: 0.11, delay: 0, tine: 0.2 });
            playMusicBoxNote(86, { duration: 0.62, volume: 0.115, delay: 0.042, tine: 0.22 });
            playMusicBoxNote(88, { duration: 0.78, volume: 0.095, delay: 0.084, tine: 0.24 });
            break;
        }
        default: {
            playMusicBoxNote(84, { duration: 0.85, volume: 0.13, delay: 0, tine: 0.18 });
            break;
        }
    }
}

/**
 * 切换静音状态并返回新的 muted 布尔值
 */
export function toggleMute() {
    muted = !muted;
    if (ctx && masterGain) {
        const now = ctx.currentTime;
        masterGain.gain.cancelScheduledValues(now);
        masterGain.gain.setValueAtTime(Math.max(0.0001, masterGain.gain.value), now);
        masterGain.gain.linearRampToValueAtTime(muted ? 0.0001 : MASTER_VOLUME, now + 0.06);
        if (!muted && ctx.state === 'suspended') {
            ctx.resume().catch(() => {});
        }
    }
    return muted;
}

/**
 * 返回当前是否静音
 */
export function isMuted() {
    return muted;
}
