/**
 * 治愈系热门圣诞 BGM 多轨演奏与交互风铃引擎（100% 离线同源，零外链）
 *
 * 音色架构：
 *   - 立体声脉冲响应混响（ConvolverNode 2.4s 暖厅 IR）+ 动态限幅压缩器
 *   - 主旋律：软毛毡电钢 / 温润钢片琴（双微失谐泛音 + 动态低通包络）
 *   - 左手伴奏：柔和滚动琶音电钢和弦（模拟真人指尖轻触）
 *   - 氛围铺底：丝绒慢起弦乐 Pad（680Hz 暖通滤波）+ 换句微弱晶莹雪铃
 *
 * 4 首热门治愈圣诞曲目无缝循环（支持切歌与导入本地 MP3）：
 *   1. Snowman · 治愈雪人（冬日摇摆治愈热曲）
 *   2. Merry Christmas · 冬夜星河（空灵五声圣诞神曲）
 *   3. Last Christmas · 暖炉微醺（浪漫 Lo-fi 电钢慢板）
 *   4. Silent Night · 初雪平安夜（温柔八音盒弦乐版）
 */

export const BGM_TRACKS = [
    { id: 'snowman', title: 'Snowman · 治愈雪人', mood: '冬日热曲' },
    { id: 'lawrence', title: 'Merry Christmas · 冬夜星河', mood: '空灵治愈' },
    { id: 'lastxmas', title: 'Last Christmas · 暖炉微醺', mood: '浪漫慢板' },
    { id: 'silent', title: 'Silent Night · 初雪平安夜', mood: '温柔八音盒' },
];

const MASTER_VOLUME = 0.7;
const BGM_VOLUME = 0.62;
const MIN_CHIME_GAP_MS = 70;

let ctx = null;
let masterGain = null;
let bgmBus = null;
let chimeBus = null;
let dryBus = null;
let reverbBus = null;
let snowNoiseBuf = null;

let muted = false;
let unlocked = false;
let bgmPlaying = false;
let trackIndex = 0;
let stepIndex = 0;
let nextNoteTime = 0;
let schedulerId = null;

let customAudio = null;
let customAudioUrl = null;
let customTrackName = '';
let onBgmChange = null;
const lastPlayedByType = new Map();

/* ============================================================================
 * 4 首热门治愈圣诞曲目总谱
 * 每步：[melodyMidi (0=休止), durBeats, chordMidiArr|null, beats, accent(0|1|2)]
 * ========================================================================== */

const TRACK_SCORES = {
    // 1. Snowman · 治愈雪人（F大调温柔 6/8 摇摆慢板，BPM 78）
    snowman: {
        bpm: 78,
        padVel: 0.048,
        steps: [
            // 前奏：温暖雪地摇篮和弦
            [69, 1.5, [53, 57, 60, 64], 1.5, 2], [72, 1.5, null, 1.5, 0],
            [74, 1.5, [50, 53, 57, 60], 1.5, 0], [72, 1.5, null, 1.5, 0],
            [69, 1.5, [55, 58, 62, 65], 1.5, 0], [67, 1.5, [48, 55, 58, 64], 1.5, 0],
            // 主歌 A（Don't cry snowman, not in front of me...）
            [69, 0.9, [53, 57, 60, 64], 1.0, 1], [72, 0.5, null, 0.5, 0], [74, 1.4, null, 1.5, 0],
            [72, 1.0, [50, 53, 57, 60], 1.0, 0], [69, 0.5, null, 0.5, 0], [67, 1.5, null, 1.5, 0],
            [69, 1.0, [55, 58, 62, 65], 1.0, 1], [67, 0.5, null, 0.5, 0], [65, 1.5, null, 1.5, 0],
            [64, 1.5, [48, 55, 58, 64], 1.5, 0], [67, 1.5, null, 1.5, 0],
            // 主歌 B（I want you to know that I'm never leaving...）
            [69, 1.0, [53, 57, 60, 64], 1.0, 1], [72, 0.5, null, 0.5, 0], [77, 1.5, null, 1.5, 0],
            [76, 1.0, [50, 53, 57, 60], 1.0, 0], [74, 0.5, null, 0.5, 0], [72, 1.5, null, 1.5, 0],
            [74, 1.0, [55, 58, 62, 65], 1.0, 1], [72, 0.5, null, 0.5, 0], [69, 1.5, null, 1.5, 0],
            [67, 2.5, [48, 55, 60, 64], 3.0, 2],
            // 副歌温暖推起（Cause I'm Mrs. Snow, till death we'll be freezing...）
            [77, 1.0, [53, 57, 60, 65], 1.0, 1], [77, 0.5, null, 0.5, 0], [76, 1.0, null, 1.0, 0], [74, 0.5, null, 0.5, 0],
            [72, 1.5, [50, 53, 57, 60], 1.5, 0], [69, 1.5, null, 1.5, 0],
            [74, 1.0, [55, 58, 62, 65], 1.0, 1], [74, 0.5, null, 0.5, 0], [72, 1.0, null, 1.0, 0], [69, 0.5, null, 0.5, 0],
            [67, 1.5, [48, 55, 58, 64], 1.5, 0], [72, 1.5, null, 1.5, 0],
            [77, 1.2, [53, 57, 60, 65], 1.0, 1], [79, 0.5, null, 0.5, 0], [81, 1.5, null, 1.5, 0],
            [77, 1.0, [50, 53, 57, 60], 1.0, 0], [74, 0.5, null, 0.5, 0], [72, 1.5, null, 1.5, 0],
            [69, 1.5, [55, 58, 62, 65], 1.5, 0], [67, 1.5, [48, 55, 58, 64], 1.5, 0],
            [65, 3.6, [53, 57, 60, 65], 4.0, 2],
        ],
    },

    // 2. Merry Christmas · 冬夜星河（D小调/F大调空灵治愈五声回旋，BPM 84）
    lawrence: {
        bpm: 84,
        padVel: 0.052,
        steps: [
            // 经典空灵回旋动机（Sol La Re Do / Sol La Fa Mi...）
            [79, 0.9, [50, 57, 62, 65], 1.0, 2], [81, 0.5, null, 0.5, 0], [74, 1.0, null, 1.0, 0], [72, 1.5, null, 1.5, 0],
            [79, 0.9, [46, 53, 58, 62], 1.0, 0], [81, 0.5, null, 0.5, 0], [77, 1.0, null, 1.0, 0], [76, 1.5, null, 1.5, 0],
            [79, 0.9, [48, 55, 60, 64], 1.0, 1], [81, 0.5, null, 0.5, 0], [74, 1.0, null, 1.0, 0], [72, 1.5, null, 1.5, 0],
            [74, 1.0, [45, 52, 57, 60], 1.0, 0], [76, 1.0, null, 1.0, 0], [72, 2.0, null, 2.0, 0],
            // 升华乐句（高八度星光闪烁）
            [86, 1.2, [46, 53, 58, 62], 1.0, 1], [84, 0.5, null, 0.5, 0], [81, 1.0, null, 1.0, 0], [79, 1.5, null, 1.5, 0],
            [81, 1.0, [48, 55, 60, 64], 1.0, 0], [79, 0.5, null, 0.5, 0], [77, 1.0, null, 1.0, 0], [76, 1.5, null, 1.5, 0],
            [74, 1.2, [50, 57, 62, 65], 1.0, 1], [76, 0.5, null, 0.5, 0], [77, 1.0, null, 1.0, 0], [81, 1.5, null, 1.5, 0],
            [79, 2.4, [48, 55, 60, 64], 2.5, 0], [76, 1.5, null, 1.5, 0],
            // 温柔回落
            [79, 1.0, [46, 53, 58, 62], 1.0, 1], [81, 0.5, null, 0.5, 0], [77, 1.0, null, 1.0, 0], [74, 1.5, null, 1.5, 0],
            [72, 1.2, [48, 55, 60, 64], 1.0, 0], [74, 1.0, null, 1.0, 0], [76, 2.0, null, 2.0, 0],
            [74, 3.8, [50, 57, 62, 65], 4.0, 2],
        ],
    },

    // 3. Last Christmas · 暖炉微醺（C大调温柔慢板电钢版，BPM 82）
    lastxmas: {
        bpm: 82,
        padVel: 0.05,
        steps: [
            // Last Christmas, I gave you my heart...
            [76, 1.4, [48, 55, 60, 64], 1.5, 2], [76, 0.8, null, 0.5, 0], [74, 1.0, null, 1.0, 0], [69, 1.0, null, 1.0, 0],
            [76, 0.8, [48, 55, 60, 64], 0.75, 0], [76, 0.7, null, 0.75, 0], [77, 0.9, null, 1.0, 0], [74, 1.6, null, 1.5, 0],
            // But the very next day, you gave it away...
            [74, 0.8, [45, 52, 57, 60], 0.75, 1], [74, 0.7, null, 0.75, 0], [76, 1.0, null, 1.0, 0], [72, 1.5, null, 1.5, 0],
            [71, 0.9, [45, 52, 57, 60], 1.0, 0], [72, 0.9, null, 1.0, 0], [71, 1.0, null, 1.0, 0], [69, 1.2, null, 1.0, 0],
            // This year, to save me from tears...
            [74, 1.5, [50, 53, 57, 60], 1.5, 1], [72, 1.0, null, 1.0, 0], [69, 1.5, null, 1.5, 0],
            [74, 0.8, [50, 53, 57, 60], 0.75, 0], [76, 0.8, null, 0.75, 0], [74, 1.0, null, 1.0, 0], [72, 1.5, null, 1.5, 0],
            // I'll give it to someone special...
            [71, 1.0, [43, 50, 55, 59], 1.0, 1], [72, 1.0, null, 1.0, 0], [74, 1.0, null, 1.0, 0], [76, 1.0, null, 1.0, 0],
            [74, 1.4, [43, 50, 55, 59], 1.5, 0], [72, 2.2, null, 2.5, 0],
            // 温柔尾声分解
            [79, 1.4, [48, 55, 60, 64], 1.5, 1], [76, 1.0, null, 1.0, 0], [74, 1.5, [45, 52, 57, 60], 1.5, 0],
            [72, 1.4, [50, 53, 57, 60], 1.5, 0], [74, 1.0, [43, 50, 55, 59], 1.0, 0], [72, 3.6, [48, 55, 60, 64], 3.5, 2],
        ],
    },

    // 4. Silent Night · 初雪平安夜（C大调温柔八音盒弦乐，BPM 72）
    silent: {
        bpm: 72,
        padVel: 0.052,
        steps: [
            [79, 1.6, [48, 55, 60, 64], 1.5, 2], [81, 0.6, null, 0.5, 0], [79, 1.0, null, 1.0, 0], [76, 3.0, [48, 55, 60, 64], 3.0, 0],
            [79, 1.6, [48, 55, 60, 64], 1.5, 0], [81, 0.6, null, 0.5, 0], [79, 1.0, null, 1.0, 0], [76, 3.0, [48, 55, 60, 64], 3.0, 0],
            [86, 2.0, [43, 50, 55, 59], 2.0, 1], [86, 1.0, null, 1.0, 0], [83, 3.0, [43, 50, 55, 59], 3.0, 0],
            [84, 2.0, [48, 55, 60, 64], 2.0, 0], [84, 1.0, null, 1.0, 0], [79, 3.0, [48, 55, 60, 64], 3.0, 0],
            [81, 2.0, [41, 48, 53, 57], 2.0, 1], [81, 1.0, null, 1.0, 0], [84, 1.5, [41, 48, 53, 57], 1.5, 0], [83, 0.6, null, 0.5, 0], [81, 1.0, null, 1.0, 0],
            [79, 1.5, [48, 55, 60, 64], 1.5, 0], [81, 0.6, null, 0.5, 0], [79, 1.0, null, 1.0, 0], [76, 3.0, [48, 55, 60, 64], 3.0, 0],
            [86, 2.0, [43, 50, 55, 59], 2.0, 1], [86, 1.0, null, 1.0, 0], [89, 1.5, [43, 50, 53, 59], 1.5, 0], [86, 0.6, null, 0.5, 0], [83, 1.0, null, 1.0, 0],
            [84, 3.0, [48, 55, 60, 64], 3.0, 0], [88, 3.0, [48, 55, 60, 64], 3.0, 0],
            [84, 1.2, [48, 55, 60, 64], 1.0, 0], [79, 1.0, null, 1.0, 0], [76, 1.2, null, 1.0, 0],
            [79, 1.5, [43, 50, 53, 59], 1.5, 0], [77, 0.6, null, 0.5, 0], [74, 1.2, null, 1.0, 0],
            [72, 4.2, [48, 55, 60, 64], 4.5, 2],
        ],
    },
};

function midiToFreq(midi) {
    return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * 程序化生成 2.4 秒柔和立体声暖厅脉冲响应（让钢琴与弦乐拥有治愈空间混响）
 */
function createWarmHallIR(audioCtx, durationSec = 2.4) {
    const rate = audioCtx.sampleRate;
    const len = Math.floor(rate * durationSec);
    const buffer = audioCtx.createBuffer(2, len, rate);

    for (let ch = 0; ch < 2; ch++) {
        const data = buffer.getChannelData(ch);
        let lp = 0;
        for (let i = 0; i < len; i++) {
            const t = i / len;
            // 指数衰减 + 柔和早期反射平滑
            const env = Math.pow(1 - t, 2.75) * Math.min(1, i / (rate * 0.025));
            const white = Math.random() * 2 - 1;
            // 一阶低通让混响尾巴温润不刺耳
            lp = lp * 0.72 + white * 0.28;
            data[i] = lp * env * 0.55;
        }
    }
    return buffer;
}

function createSnowBellBuffer(audioCtx) {
    const rate = audioCtx.sampleRate;
    const len = Math.floor(rate * 0.28);
    const buf = audioCtx.createBuffer(1, len, rate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
        const t = i / len;
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, 3.2);
    }
    return buf;
}

function ensureContext() {
    if (typeof window === 'undefined') return null;
    if (!ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return null;
        ctx = new AudioCtx();

        const compressor = ctx.createDynamicsCompressor();
        compressor.threshold.setValueAtTime(-16, ctx.currentTime);
        compressor.knee.setValueAtTime(20, ctx.currentTime);
        compressor.ratio.setValueAtTime(3.0, ctx.currentTime);
        compressor.attack.setValueAtTime(0.005, ctx.currentTime);
        compressor.release.setValueAtTime(0.22, ctx.currentTime);
        compressor.connect(ctx.destination);

        masterGain = ctx.createGain();
        masterGain.gain.setValueAtTime(muted ? 0.0001 : MASTER_VOLUME, ctx.currentTime);
        masterGain.connect(compressor);

        // 干声暖度低通
        dryBus = ctx.createBiquadFilter();
        dryBus.type = 'lowpass';
        dryBus.frequency.setValueAtTime(4200, ctx.currentTime);
        dryBus.Q.setValueAtTime(0.5, ctx.currentTime);
        dryBus.connect(masterGain);

        // 立体声暖厅卷积混响总线
        reverbBus = ctx.createGain();
        const convolver = ctx.createConvolver();
        convolver.buffer = createWarmHallIR(ctx, 2.4);
        const wetFilter = ctx.createBiquadFilter();
        wetFilter.type = 'lowpass';
        wetFilter.frequency.setValueAtTime(2400, ctx.currentTime);
        const wetGain = ctx.createGain();
        wetGain.gain.setValueAtTime(0.42, ctx.currentTime);
        reverbBus.connect(convolver);
        convolver.connect(wetFilter);
        wetFilter.connect(wetGain);
        wetGain.connect(masterGain);

        // BGM 独立音量通道（支持温柔淡入淡出，不影响交互风铃瞬态）
        bgmBus = ctx.createGain();
        bgmBus.gain.setValueAtTime(0.0001, ctx.currentTime);
        bgmBus.connect(dryBus);
        bgmBus.connect(reverbBus);

        chimeBus = ctx.createGain();
        chimeBus.gain.setValueAtTime(0.92, ctx.currentTime);
        chimeBus.connect(dryBus);
        chimeBus.connect(reverbBus);

        snowNoiseBuf = createSnowBellBuffer(ctx);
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

function emitBgmChange() {
    if (typeof onBgmChange === 'function') {
        onBgmChange(getBgmState());
    }
}

export function setBgmChangeCallback(cb) {
    onBgmChange = cb;
}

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

/* ============================================================================
 * 治愈乐器发音器（毛毡电钢 / 左手滚弦 / 丝绒弦乐 Pad / 微弱雪铃）
 * ========================================================================== */

function playFeltPiano(midi, startTime, durationSec, velocity = 0.14) {
    const audio = ensureContext();
    if (!audio || !bgmBus || muted) return;

    const freq = midiToFreq(midi);
    const dur = Math.max(0.45, durationSec);

    const filter = audio.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.min(3400, freq * 4.6), startTime);
    filter.frequency.exponentialRampToValueAtTime(Math.max(520, freq * 1.6), startTime + dur * 0.72);

    const env = audio.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(velocity, startTime + 0.022);
    env.gain.exponentialRampToValueAtTime(Math.max(0.0002, velocity * 0.42), startTime + dur * 0.36);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + dur + 0.35);

    // 双微失谐主振（营造暖电钢丝滑合唱厚度）
    const oscA = audio.createOscillator();
    oscA.type = 'sine';
    oscA.frequency.setValueAtTime(freq, startTime);
    oscA.detune.setValueAtTime(-3.2, startTime);

    const oscB = audio.createOscillator();
    oscB.type = 'triangle';
    oscB.frequency.setValueAtTime(freq, startTime);
    oscB.detune.setValueAtTime(3.2, startTime);
    const gainB = audio.createGain();
    gainB.gain.setValueAtTime(0.32, startTime);

    // 柔和钢片琴高八度空气泛音
    const celesta = audio.createOscillator();
    celesta.type = 'sine';
    celesta.frequency.setValueAtTime(freq * 2, startTime);
    const celestaGain = audio.createGain();
    celestaGain.gain.setValueAtTime(0.14, startTime);
    celestaGain.gain.exponentialRampToValueAtTime(0.0008, startTime + Math.min(0.65, dur * 0.55));

    oscA.connect(filter);
    oscB.connect(gainB);
    gainB.connect(filter);
    celesta.connect(celestaGain);
    celestaGain.connect(filter);
    filter.connect(env);
    env.connect(bgmBus);

    const stopAt = startTime + dur + 0.42;
    oscA.start(startTime);
    oscB.start(startTime);
    celesta.start(startTime);
    oscA.stop(stopAt);
    oscB.stop(stopAt);
    celesta.stop(stopAt);
}

function playWarmChord(chordMidis, startTime, durationSec, padVel = 0.048) {
    const audio = ensureContext();
    if (!audio || !bgmBus || muted || !Array.isArray(chordMidis)) return;

    // 左手柔和滚动分解和弦
    chordMidis.forEach((m, idx) => {
        const t = startTime + idx * 0.048;
        playFeltPiano(m, t, durationSec * 0.92, idx === 0 ? 0.088 : 0.062);
    });

    // 丝绒慢起弦乐 Pad（极暖低通）
    const padFilter = audio.createBiquadFilter();
    padFilter.type = 'lowpass';
    padFilter.frequency.setValueAtTime(680, startTime);
    padFilter.Q.setValueAtTime(0.6, startTime);

    const padEnv = audio.createGain();
    const totalDur = Math.max(1.8, durationSec * 1.35);
    padEnv.gain.setValueAtTime(0.0001, startTime);
    padEnv.gain.linearRampToValueAtTime(padVel, startTime + Math.min(0.85, totalDur * 0.38));
    padEnv.gain.exponentialRampToValueAtTime(0.0001, startTime + totalDur + 0.6);

    padFilter.connect(padEnv);
    padEnv.connect(bgmBus);

    const voices = chordMidis.slice(0, 3);
    voices.forEach((m, i) => {
        const osc = audio.createOscillator();
        osc.type = i === 0 ? 'triangle' : 'sawtooth';
        osc.frequency.setValueAtTime(midiToFreq(m), startTime);
        osc.detune.setValueAtTime(i === 1 ? -5 : i === 2 ? 5 : 0, startTime);
        const g = audio.createGain();
        g.gain.setValueAtTime(i === 0 ? 0.55 : 0.24, startTime);
        osc.connect(g);
        g.connect(padFilter);
        osc.start(startTime);
        osc.stop(startTime + totalDur + 0.68);
    });
}

function playSoftSnowShimmer(startTime) {
    const audio = ensureContext();
    if (!audio || !bgmBus || !snowNoiseBuf || muted) return;

    const src = audio.createBufferSource();
    src.buffer = snowNoiseBuf;

    const bp = audio.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(5400, startTime);
    bp.Q.setValueAtTime(4.5, startTime);

    const gain = audio.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(0.022, startTime + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.26);

    src.connect(bp);
    bp.connect(gain);
    gain.connect(bgmBus);
    src.start(startTime);
}

/* ============================================================================
 * 前瞻节拍调度器（Lookahead Scheduler，保证 iPad 渲染繁忙时节奏依然丝滑稳定）
 * ========================================================================== */

function scheduleLoop() {
    if (!bgmPlaying || customAudioUrl) return;
    const audio = ensureContext();
    if (!audio || audio.state !== 'running') return;

    const trackMeta = BGM_TRACKS[trackIndex] || BGM_TRACKS[0];
    const score = TRACK_SCORES[trackMeta.id] || TRACK_SCORES.snowman;
    const secPerBeat = 60 / score.bpm;

    // 防止切后台归来时间追赶堆积
    if (nextNoteTime < audio.currentTime - 0.35) {
        nextNoteTime = audio.currentTime + 0.06;
    }

    while (nextNoteTime < audio.currentTime + 0.22) {
        const step = score.steps[stepIndex];
        if (step) {
            const [melodyMidi, durBeats, chord, beats, accent] = step;
            const stepSec = Math.max(0.18, beats * secPerBeat);
            const noteDur = Math.max(0.35, durBeats * secPerBeat);

            if (chord) {
                playWarmChord(chord, nextNoteTime, Math.max(1.5, stepSec * 2.1), score.padVel);
            }
            if (melodyMidi > 0) {
                const vel = accent === 2 ? 0.145 : accent === 1 ? 0.135 : 0.118;
                playFeltPiano(melodyMidi, nextNoteTime, noteDur * 1.15, vel);
            }
            if (accent === 2) {
                playSoftSnowShimmer(nextNoteTime + 0.04);
            }
            nextNoteTime += stepSec;
        }

        stepIndex += 1;
        if (stepIndex >= score.steps.length) {
            // 当前曲目演奏完，温柔停顿 1.2s 自动无缝切入下一首热门治愈圣诞曲
            stepIndex = 0;
            trackIndex = (trackIndex + 1) % BGM_TRACKS.length;
            nextNoteTime += 1.1;
            emitBgmChange();
            break;
        }
    }
}

function fadeBgmGain(target, seconds = 1.0) {
    const audio = ensureContext();
    if (!audio || !bgmBus) return;
    const now = audio.currentTime;
    bgmBus.gain.cancelScheduledValues(now);
    bgmBus.gain.setValueAtTime(Math.max(0.0001, bgmBus.gain.value), now);
    bgmBus.gain.linearRampToValueAtTime(Math.max(0.0001, target), now + seconds);
}

export function startBgm() {
    unlockAudio();
    const audio = ensureContext();
    if (!audio) return false;

    bgmPlaying = true;

    if (customAudio && customAudioUrl) {
        customAudio.muted = muted;
        customAudio.play().catch(() => {});
        emitBgmChange();
        return true;
    }

    if (audio.state === 'suspended') {
        audio.resume().catch(() => {});
    }
    nextNoteTime = audio.currentTime + 0.08;
    fadeBgmGain(muted ? 0.0001 : BGM_VOLUME, 1.2);

    if (!schedulerId) {
        schedulerId = setInterval(scheduleLoop, 60);
    }
    emitBgmChange();
    return true;
}

export function pauseBgm() {
    bgmPlaying = false;
    if (schedulerId) {
        clearInterval(schedulerId);
        schedulerId = null;
    }
    if (customAudio) {
        customAudio.pause();
    }
    fadeBgmGain(0.0001, 0.35);
    emitBgmChange();
}

export function toggleBgm() {
    if (bgmPlaying) {
        pauseBgm();
        return false;
    }
    return startBgm();
}

export function selectTrack(indexOrId) {
    if (customAudio) {
        customAudio.pause();
        customAudioUrl = null;
        customTrackName = '';
    }
    if (typeof indexOrId === 'number') {
        trackIndex = ((indexOrId % BGM_TRACKS.length) + BGM_TRACKS.length) % BGM_TRACKS.length;
    } else {
        const idx = BGM_TRACKS.findIndex((t) => t.id === indexOrId);
        if (idx >= 0) trackIndex = idx;
    }
    stepIndex = 0;
    const audio = ensureContext();
    if (audio) nextNoteTime = audio.currentTime + 0.08;
    startBgm();
    return BGM_TRACKS[trackIndex];
}

export function nextTrack() {
    const nextIdx = customAudioUrl ? trackIndex : (trackIndex + 1) % BGM_TRACKS.length;
    return selectTrack(nextIdx);
}

export async function loadCustomBgmFile(file) {
    if (!file || typeof URL === 'undefined') return false;
    if (schedulerId) {
        clearInterval(schedulerId);
        schedulerId = null;
    }
    fadeBgmGain(0.0001, 0.25);

    if (customAudioUrl) {
        URL.revokeObjectURL(customAudioUrl);
    }
    customAudioUrl = URL.createObjectURL(file);
    customTrackName = file.name.replace(/\.[^.]+$/, '');

    if (!customAudio) {
        customAudio = new Audio();
        customAudio.loop = true;
    }
    customAudio.src = customAudioUrl;
    customAudio.volume = 0.72;
    customAudio.muted = muted;
    bgmPlaying = true;
    try {
        await customAudio.play();
    } catch {
        // 某些浏览器需再次触摸
    }
    emitBgmChange();
    return true;
}

export function getBgmState() {
    const isCustom = Boolean(customAudioUrl);
    const track = isCustom
        ? { id: 'custom', title: customTrackName || '本地背景音乐', mood: '自定义' }
        : BGM_TRACKS[trackIndex] || BGM_TRACKS[0];
    return {
        playing: bgmPlaying,
        muted,
        trackIndex,
        track,
        isCustom,
    };
}

/* ============================================================================
 * 交互反馈风铃音效（手势确认 / 选树 / 切卡 / 比耶祝福）
 * ========================================================================== */

function playMusicBoxNote(midi, { duration = 1.0, volume = 0.14, delay = 0, tine = 0.14 } = {}) {
    const audio = ensureContext();
    if (!audio || !chimeBus || muted) return;

    const now = audio.currentTime + delay;
    const freq = midiToFreq(midi);

    const env = audio.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(volume, now + 0.012);
    env.gain.exponentialRampToValueAtTime(Math.max(0.0002, volume * 0.34), now + duration * 0.35);
    env.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    env.connect(chimeBus);

    const fund = audio.createOscillator();
    fund.type = 'sine';
    fund.frequency.setValueAtTime(freq, now);
    fund.connect(env);

    const overtone = audio.createOscillator();
    const overGain = audio.createGain();
    overtone.type = 'triangle';
    overtone.frequency.setValueAtTime(freq * 2, now);
    overGain.gain.setValueAtTime(tine, now);
    overGain.gain.exponentialRampToValueAtTime(0.0008, now + Math.min(0.42, duration * 0.45));
    overtone.connect(overGain);
    overGain.connect(env);

    const stopAt = now + duration + 0.06;
    fund.start(now);
    overtone.start(now);
    fund.stop(stopAt);
    overtone.stop(stopAt);
}

export function playChime(type = 'select') {
    if (muted) return;
    const audio = ensureContext();
    if (!audio) return;
    if (audio.state === 'suspended') {
        audio.resume().catch(() => {});
    }

    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const prevMs = lastPlayedByType.get(type) || 0;
    if (nowMs - prevMs < MIN_CHIME_GAP_MS) return;
    lastPlayedByType.set(type, nowMs);

    switch (type) {
        case 'select':
            playMusicBoxNote(79, { duration: 0.72, volume: 0.13, delay: 0 });
            playMusicBoxNote(84, { duration: 0.95, volume: 0.14, delay: 0.08 });
            break;
        case 'expand':
            [72, 76, 79, 83, 88].forEach((m, i) =>
                playMusicBoxNote(m, { duration: 1.05, volume: 0.11, delay: i * 0.06 })
            );
            break;
        case 'compact':
            [84, 79, 76, 72].forEach((m, i) =>
                playMusicBoxNote(m, { duration: 0.85, volume: 0.11, delay: i * 0.06 })
            );
            break;
        case 'greeting':
            [72, 76, 79, 84, 88].forEach((m, i) =>
                playMusicBoxNote(m, { duration: 1.45, volume: 0.12, delay: i * 0.075 })
            );
            break;
        case 'sparkle':
            [84, 88, 91, 96].forEach((m, i) =>
                playMusicBoxNote(m, { duration: 0.65, volume: 0.095, delay: i * 0.048 })
            );
            break;
        case 'swipe':
            playMusicBoxNote(81, { duration: 0.55, volume: 0.11, delay: 0 });
            playMusicBoxNote(86, { duration: 0.72, volume: 0.11, delay: 0.065 });
            break;
        default:
            playMusicBoxNote(84, { duration: 0.75, volume: 0.12, delay: 0 });
            break;
    }
}

export function toggleMute() {
    muted = !muted;
    const audio = ensureContext();
    if (audio && masterGain) {
        const now = audio.currentTime;
        masterGain.gain.cancelScheduledValues(now);
        masterGain.gain.setValueAtTime(Math.max(0.0001, masterGain.gain.value), now);
        masterGain.gain.linearRampToValueAtTime(muted ? 0.0001 : MASTER_VOLUME, now + 0.12);
    }
    if (bgmPlaying && !customAudioUrl) {
        fadeBgmGain(muted ? 0.0001 : BGM_VOLUME, 0.15);
    }
    if (customAudio) {
        customAudio.muted = muted;
    }
    emitBgmChange();
    return muted;
}

export function isMuted() {
    return muted;
}
