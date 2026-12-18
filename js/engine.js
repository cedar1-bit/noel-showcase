/**
 * Noel Showcase 3D 双模式圣诞树引擎（单 WebGLRenderer + Scissor 多视口九宫格 + 全屏手势舞台）
 *
 * 设计要点：
 *   - 全局唯一 WebGLRenderer，规避 iPad Safari WebGL Context 上限导致的闪退与黑屏
 *   - 宫格模式 ('grid')：8 棵主题树共享核心 BufferGeometry 与着色器，通过 setScissorTest 精准渲染至对应 DOM 槽位
 *   - 全屏舞台模式 ('stage')：高配粒子形变（圣诞树 <-> 树核保留星环星系）、双色形变丝带、4 种 3D 发光树顶、
 *     InstancedMesh 装饰球、礼盒、星环 3D 漂浮汉字、8 张程序化纪念拍立得、景深飘雪、闪烁星海与水波涟漪庆祝特效
 *   - 零全局单例冲突、零外网 CDN 依赖，可完整 dispose()
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const TREE_DIM = {
    height: 23,
    radius: 8.2,
    tiers: 11,
    ribbonTurns: 4.3,
};

const STAGE_CAMERA_DEFAULT = {
    fov: 42,
    z: 42,
    y: 1.6,
    targetY: 0.4,
    minDistance: 15,
    maxDistance: 88,
};

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

/* ============================================================================
 * 共享 GLSL 着色器源码
 * ========================================================================== */

const SKY_VERT = /* glsl */ `
    varying vec2 vUv;
    void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.9999, 1.0);
    }
`;

const SKY_FRAG = /* glsl */ `
    uniform vec3 uCenterColor;
    uniform vec3 uEdgeColor;
    varying vec2 vUv;
    void main() {
        vec2 p = vUv - vec2(0.5, 0.48);
        p.x *= 1.22;
        float d = length(p);
        float t = smoothstep(0.04, 0.88, d);
        vec3 col = mix(uCenterColor, uEdgeColor, t);
        gl_FragColor = vec4(col, 1.0);
    }
`;

const FLOOR_VERT = /* glsl */ `
    varying vec2 vUv;
    void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
`;

const FLOOR_FRAG = /* glsl */ `
    uniform float uTime;
    uniform float uRipple;
    uniform float uExpansion;
    uniform vec3 uFloorColor;
    uniform vec3 uRingColor;
    varying vec2 vUv;

    void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        if (r > 1.0) discard;

        float centerPool = exp(-r * r * 5.0) * 0.46;
        float wideAura = exp(-r * r * 1.9) * 0.18;

        float subtleRing1 = exp(-pow((r - 0.36) * 26.0, 2.0)) * 0.22;
        float subtleRing2 = exp(-pow((r - 0.62) * 30.0, 2.0)) * (0.12 + 0.26 * uExpansion);

        float rippleWave = 0.0;
        if (uRipple > 0.001) {
            float r1 = fract(uRipple);
            float r2 = fract(uRipple + 0.33);
            float fade = sin(clamp(uRipple, 0.0, 1.0) * 3.14159265);
            rippleWave += exp(-pow((r - r1 * 0.88) * 28.0, 2.0)) * 0.95 * fade;
            rippleWave += exp(-pow((r - r2 * 0.88) * 32.0, 2.0)) * 0.62 * fade;
            rippleWave += exp(-r * r * 14.0) * 0.72 * fade;
        }

        float angle = atan(p.y, p.x);
        float shimmer = 0.5 + 0.5 * sin(r * 42.0 - uTime * 2.2 + sin(angle * 6.0));
        float specks = pow(shimmer, 5.5) * exp(-r * r * 2.8) * 0.22;

        vec3 col = uFloorColor * (centerPool + wideAura + specks)
                 + uRingColor * (subtleRing1 + subtleRing2 + rippleWave);

        float edgeFade = smoothstep(1.0, 0.42, r);
        float alpha = clamp((centerPool + wideAura + subtleRing1 + subtleRing2 + rippleWave + specks) * edgeFade, 0.0, 0.94);

        gl_FragColor = vec4(col, alpha);
    }
`;

const PINE_VERT = /* glsl */ `
    attribute vec3 aTreePos;
    attribute vec3 aGalaxyPos;
    attribute float aColorMix;
    attribute float aSize;
    attribute float aPhase;
    attribute float aRole;

    uniform float uTime;
    uniform float uPixelRatio;
    uniform float uPointScale;
    uniform float uExpansion;
    uniform float uPulse;

    varying float vColorMix;
    varying float vTwinkle;
    varying float vAlpha;
    varying float vSparkle;
    varying float vPulse;

    mat2 rot2(float a) {
        float c = cos(a), s = sin(a);
        return mat2(c, -s, s, c);
    }

    void main() {
        float e = smoothstep(0.0, 1.0, uExpansion);
        vec3 pos = mix(aTreePos, aGalaxyPos, e);

        // 展开态下外圈星尘轻盈绕轨公转
        if (e > 0.01 && aRole > 0.5) {
            float orbitAngle = uTime * 0.24 * e;
            pos.xz = rot2(orbitAngle) * pos.xz;
            pos.y += sin(uTime * 1.45 + aPhase * 6.283) * 0.55 * e;
        }

        // 多层松枝呼吸微动
        float breathe = sin(uTime * 1.7 + aPhase * 6.283) * 0.08;
        pos.x += breathe * (0.42 + aColorMix);
        pos.z += cos(uTime * 1.5 + aPhase * 6.283) * 0.08 * (0.42 + aColorMix);

        vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
        float dist = max(1.0, -mvPosition.z);

        float twinkle = 0.55 + 0.45 * sin(uTime * (2.2 + aRole * 1.6) + aPhase * 6.28318);
        float sizeBoost = 1.0 + uPulse * 0.32 + e * 0.12;
        gl_PointSize = aSize * sizeBoost * uPointScale * uPixelRatio * (114.0 / dist);
        gl_PointSize = clamp(gl_PointSize, 1.0, 16.0);

        vColorMix = aColorMix;
        vTwinkle = twinkle;
        vSparkle = step(0.88, fract(aPhase * 13.73));
        vPulse = uPulse;
        vAlpha = 0.48 + 0.38 * twinkle;

        gl_Position = projectionMatrix * mvPosition;
    }
`;

const PINE_FRAG = /* glsl */ `
    uniform vec3 uColorCore;
    uniform vec3 uColorMid;
    uniform vec3 uColorTip;
    uniform vec3 uColorSparkle;
    uniform float uDensityGain;

    varying float vColorMix;
    varying float vTwinkle;
    varying float vAlpha;
    varying float vSparkle;
    varying float vPulse;

    void main() {
        vec2 uv = gl_PointCoord - 0.5;
        float d = length(uv);
        if (d > 0.5) discard;

        float core = exp(-d * d * 23.0);
        float halo = smoothstep(0.5, 0.04, d) * 0.58;

        float crossStar = 0.0;
        if (vSparkle > 0.5 || vPulse > 0.25) {
            float h = exp(-abs(uv.y) * 26.0) * exp(-abs(uv.x) * 7.5);
            float v = exp(-abs(uv.x) * 26.0) * exp(-abs(uv.y) * 7.5);
            crossStar = (h + v) * 0.56 * (0.5 + 0.5 * vTwinkle);
        }

        vec3 col = mix(uColorCore, uColorMid, smoothstep(0.0, 0.55, vColorMix));
        col = mix(col, uColorTip, smoothstep(0.52, 1.0, vColorMix));
        col = mix(col, uColorSparkle, clamp(vSparkle * 0.76 * vTwinkle + core * 0.18 + vPulse * 0.35, 0.0, 1.0));

        float gain = mix(0.25, 0.62, vSparkle) * uDensityGain + vPulse * 0.16;
        float intensity = clamp(core * 0.9 + halo * 0.3 + crossStar, 0.0, 1.2);
        gl_FragColor = vec4(col * (0.76 + 0.44 * vTwinkle + vPulse * 0.45), intensity * vAlpha * gain);
    }
`;

const RIBBON_VERT = /* glsl */ `
    attribute vec3 aGalaxyPos;
    attribute float aProgress;

    uniform float uExpansion;
    uniform float uTime;

    varying vec2 vUv;
    varying float vProgress;

    void main() {
        vUv = uv;
        vProgress = aProgress;
        float e = smoothstep(0.0, 1.0, uExpansion);
        vec3 pos = mix(position, aGalaxyPos, e);
        pos.y += sin(aProgress * 18.0 - uTime * 2.15) * (0.08 + 0.28 * e);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
    }
`;

const RIBBON_FRAG = /* glsl */ `
    uniform vec3 uColor;
    uniform float uTime;
    uniform float uOpacity;
    uniform float uPulse;

    varying vec2 vUv;
    varying float vProgress;

    void main() {
        float edge = 1.0 - abs(vUv.y - 0.5) * 2.0;
        float softEdge = smoothstep(0.0, 0.42, edge);
        float centerSheen = pow(max(0.0, edge), 2.4);

        float flow = 0.65 + 0.35 * sin(vProgress * 32.0 - uTime * 3.8);
        vec3 col = uColor * (0.78 + 0.4 * flow + 0.35 * centerSheen + uPulse * 0.35)
                 + vec3(1.0) * (centerSheen * 0.26 + uPulse * 0.18);

        float endFade = smoothstep(0.0, 0.03, vProgress) * smoothstep(1.0, 0.965, vProgress);
        float alpha = softEdge * (0.68 + 0.24 * flow) * uOpacity * endFade;
        gl_FragColor = vec4(col, alpha);
    }
`;

const RIBBON_DUST_VERT = /* glsl */ `
    attribute vec3 aGalaxyPos;
    attribute float aProgress;
    attribute float aSize;

    uniform float uExpansion;
    uniform float uTime;
    uniform float uPixelRatio;
    uniform float uPointScale;

    varying float vAlpha;

    void main() {
        float e = smoothstep(0.0, 1.0, uExpansion);
        vec3 p = mix(position, aGalaxyPos, e);
        p.y += sin(uTime * 2.4 + aProgress * 24.0) * 0.12;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = clamp(aSize * uPointScale * uPixelRatio * (175.0 / max(1.0, -mv.z)), 1.0, 16.0);
        vAlpha = 0.48 + 0.52 * sin(uTime * 3.5 + aProgress * 40.0);
        gl_Position = projectionMatrix * mv;
    }
`;

const RIBBON_DUST_FRAG = /* glsl */ `
    uniform vec3 uColor;
    varying float vAlpha;
    void main() {
        float d = length(gl_PointCoord - 0.5);
        if (d > 0.5) discard;
        float g = exp(-d * d * 20.0);
        gl_FragColor = vec4(uColor * 1.35, g * vAlpha);
    }
`;

// 宫格卡片专用 GPU 飘雪（零 CPU 更新开销）
const GPU_SNOW_VERT = /* glsl */ `
    attribute float aSize;
    attribute float aPhase;
    attribute float aSpeed;

    uniform float uTime;
    uniform float uPixelRatio;
    uniform float uPointScale;
    uniform float uAreaY;

    varying float vAlpha;

    void main() {
        vec3 pos = position;
        float halfY = uAreaY * 0.5;
        pos.y = mod(pos.y + halfY - uTime * aSpeed, uAreaY) - halfY;
        pos.x += sin(uTime * 0.85 + aPhase * 6.283) * 0.9;
        pos.z += cos(uTime * 0.68 + aPhase * 4.712) * 0.45;

        vec4 mv = modelViewMatrix * vec4(pos, 1.0);
        float dist = max(1.0, -mv.z);
        gl_PointSize = clamp(aSize * uPointScale * uPixelRatio * (175.0 / dist), 1.0, 16.0);
        float edgeY = smoothstep(-halfY, -halfY + 4.0, pos.y) * smoothstep(halfY, halfY - 4.0, pos.y);
        vAlpha = (0.42 + 0.45 * sin(uTime * 1.8 + aPhase * 6.283)) * edgeY;
        gl_Position = projectionMatrix * mv;
    }
`;

const STAGE_SNOW_VERT = /* glsl */ `
    attribute float aSize;
    attribute float aPhase;

    uniform float uTime;
    uniform float uPixelRatio;

    varying float vAlpha;

    void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        float dist = max(1.0, -mv.z);
        gl_PointSize = clamp(aSize * uPixelRatio * (185.0 / dist), 1.2, 22.0);
        vAlpha = 0.45 + 0.45 * sin(uTime * 1.8 + aPhase);
        gl_Position = projectionMatrix * mv;
    }
`;

const SNOW_FRAG = /* glsl */ `
    uniform vec3 uColor;
    uniform float uOpacity;
    varying float vAlpha;
    void main() {
        vec2 uv = gl_PointCoord - 0.5;
        float d = length(uv);
        if (d > 0.5) discard;
        float core = exp(-d * d * 18.0);
        float soft = smoothstep(0.5, 0.08, d);
        float alpha = (core * 0.65 + soft * 0.35) * vAlpha * uOpacity;
        gl_FragColor = vec4(uColor, alpha);
    }
`;

const STAR_VERT = /* glsl */ `
    attribute float aSize;
    attribute float aPhase;

    uniform float uTime;
    uniform float uPixelRatio;

    varying float vTwinkle;

    void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        float dist = max(1.0, -mv.z);
        gl_PointSize = clamp(aSize * uPixelRatio * (260.0 / dist), 1.0, 9.5);
        vTwinkle = 0.35 + 0.65 * (0.5 + 0.5 * sin(uTime * 1.45 + aPhase));
        gl_Position = projectionMatrix * mv;
    }
`;

const STAR_FRAG = /* glsl */ `
    uniform vec3 uColor;
    varying float vTwinkle;
    void main() {
        vec2 uv = gl_PointCoord - 0.5;
        float d = length(uv);
        if (d > 0.5) discard;
        float glow = exp(-d * d * 24.0);
        float crossH = exp(-abs(uv.y) * 28.0) * exp(-abs(uv.x) * 7.0) * 0.55;
        float crossV = exp(-abs(uv.x) * 28.0) * exp(-abs(uv.y) * 7.0) * 0.55;
        float a = clamp(glow + crossH + crossV, 0.0, 1.0) * vTwinkle;
        gl_FragColor = vec4(uColor, a * 0.85);
    }
`;

/* ============================================================================
 * 工具函数与程序化几何/纹理工厂
 * ========================================================================== */

function damp(lambda, dt) {
    return 1 - Math.exp(-lambda * dt);
}

function detectMobileOrTablet() {
    if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
    const ua = navigator.userAgent || '';
    const isIpadDesktopMode = /Macintosh/i.test(ua) && (navigator.maxTouchPoints || 0) > 1;
    const isTouchUa = /iPad|iPhone|iPod|Android|Mobile|Tablet/i.test(ua);
    const coarse = Boolean(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
    return isIpadDesktopMode || isTouchUa || coarse;
}

function createSeededRandom(seed) {
    let s = seed >>> 0;
    return () => {
        s = (s + 0x6d2b79f5) | 0;
        let t = Math.imul(s ^ (s >>> 15), 1 | s);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function createFlareTexture() {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');
    const cx = 128;
    const cy = 128;

    const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, 122);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.18, 'rgba(255,248,230,0.88)');
    grad.addColorStop(0.46, 'rgba(255,224,175,0.24)');
    grad.addColorStop(1, 'rgba(255,224,175,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);

    ctx.save();
    ctx.translate(cx, cy);
    const drawRay = (rx, ry, alpha) => {
        const g = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
        g.addColorStop(0, `rgba(255,255,255,${alpha})`);
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.scale(1, ry / rx);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(0, 0, rx, 0, Math.PI * 2);
        ctx.fill();
        ctx.setTransform(1, 0, 0, 1, cx, cy);
    };
    drawRay(124, 9, 0.85);
    drawRay(9, 124, 0.85);
    ctx.restore();

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
}

function buildPineGeometry(count, seed = 20261225) {
    const rand = createSeededRandom(seed);
    const H = TREE_DIM.height;
    const R = TREE_DIM.radius;
    const tiers = TREE_DIM.tiers;

    const positions = new Float32Array(count * 3);
    const treePos = new Float32Array(count * 3);
    const galaxyPos = new Float32Array(count * 3);
    const colorMix = new Float32Array(count);
    const sizes = new Float32Array(count);
    const phases = new Float32Array(count);
    const roles = new Float32Array(count);

    for (let i = 0; i < count; i++) {
        const i3 = i * 3;
        const hNorm = Math.pow(rand(), 0.82);
        const baseY = hNorm * H - H * 0.5;

        const tierPos = hNorm * tiers;
        const tierFrac = tierPos - Math.floor(tierPos);
        const tierEnvelope = 1.0 - 0.25 * Math.pow(tierFrac, 0.85);
        const coneMaxR = Math.max(0.28, R * Math.pow(1.0 - hNorm, 0.94) * tierEnvelope);

        const isCore = rand() < 0.30;
        const boughsInTier = Math.max(5, Math.round(9 - hNorm * 4));
        const boughIdx = Math.floor(rand() * boughsInTier);
        const boughBaseAngle =
            (boughIdx / boughsInTier) * Math.PI * 2 + Math.floor(tierPos) * 0.618 * Math.PI;

        let radialFrac;
        let angle;
        let droopY;

        if (isCore) {
            radialFrac = Math.pow(rand(), 0.7) * 0.58;
            angle = rand() * Math.PI * 2;
            droopY = (rand() - 0.5) * 0.5;
        } else {
            radialFrac = 0.36 + 0.64 * Math.pow(rand(), 0.62);
            const angularSpread = (rand() - 0.5) * (0.48 + 0.35 * (1.0 - radialFrac));
            angle = boughBaseAngle + angularSpread;
            droopY =
                -Math.pow(radialFrac, 1.55) * (1.18 * (1.0 - hNorm * 0.55)) +
                (rand() - 0.5) * 0.38;
        }

        const r = coneMaxR * radialFrac;
        const tx = Math.cos(angle) * r;
        const ty = baseY + droopY;
        const tz = Math.sin(angle) * r;

        positions[i3] = tx;
        positions[i3 + 1] = ty;
        positions[i3 + 2] = tz;

        treePos[i3] = tx;
        treePos[i3 + 1] = ty;
        treePos[i3 + 2] = tz;

        // 树核保留微光剪影（54%），外圈粒子舒展成三旋臂星环星云（46%）
        const staysInCore = isCore || rand() < 0.36;
        if (staysInCore) {
            roles[i] = 0.0;
            galaxyPos[i3] = tx * 0.88;
            galaxyPos[i3 + 1] = ty * 0.92;
            galaxyPos[i3 + 2] = tz * 0.88;
        } else {
            roles[i] = 1.0;
            const arm = i % 3;
            const gr = 10.5 + Math.pow(rand(), 0.84) * 17.0;
            const ga = arm * ((Math.PI * 2) / 3) + gr * 0.24 + (rand() - 0.5) * 1.15;
            const gy = (rand() - 0.5) * 13.5 * (1.0 - gr / 36.0);
            galaxyPos[i3] = Math.cos(ga) * gr;
            galaxyPos[i3 + 1] = gy;
            galaxyPos[i3 + 2] = Math.sin(ga) * gr;
        }

        colorMix[i] = THREE.MathUtils.clamp(radialFrac * 0.86 + hNorm * 0.22, 0, 1);
        sizes[i] = isCore ? 0.58 + rand() * 0.85 : 0.7 + rand() * 1.48;
        phases[i] = rand();
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aTreePos', new THREE.BufferAttribute(treePos, 3));
    geo.setAttribute('aGalaxyPos', new THREE.BufferAttribute(galaxyPos, 3));
    geo.setAttribute('aColorMix', new THREE.BufferAttribute(colorMix, 1));
    geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geo.setAttribute('aRole', new THREE.BufferAttribute(roles, 1));
    return geo;
}

function buildRibbonGeometry({ phaseOffset, width, turns, orbitRadius, tiltX, tiltZ, segs = 280 }) {
    const H = TREE_DIM.height;
    const R = TREE_DIM.radius;

    const positions = new Float32Array((segs + 1) * 2 * 3);
    const galaxyPos = new Float32Array((segs + 1) * 2 * 3);
    const uvs = new Float32Array((segs + 1) * 2 * 2);
    const progress = new Float32Array((segs + 1) * 2);
    const indices = [];

    const qTilt = new THREE.Quaternion().setFromEuler(new THREE.Euler(tiltX, 0, tiltZ, 'XYZ'));
    const vOrb = new THREE.Vector3();
    const vNorm = new THREE.Vector3();

    for (let i = 0; i <= segs; i++) {
        const t = i / segs;
        const y = t * (H * 0.94) - H * 0.48;
        const radius = Math.max(0.42, (R + 0.65) * Math.pow(1.0 - t, 0.92));
        const angle = t * turns * Math.PI * 2 + phaseOffset;

        const cx = Math.cos(angle) * radius;
        const cz = Math.sin(angle) * radius;

        const w = width * (1.0 - t * 0.44);
        const halfH = w * 0.55;
        const nx = Math.cos(angle) * w * 0.22;
        const nz = Math.sin(angle) * w * 0.22;

        const orbAngle = t * Math.PI * 4.0 + phaseOffset;
        const orbR = orbitRadius + Math.sin(t * Math.PI * 2.0) * 1.8;
        vOrb.set(Math.cos(orbAngle) * orbR, (t - 0.5) * 4.6, Math.sin(orbAngle) * orbR).applyQuaternion(qTilt);
        vNorm.set(0, w * 0.52, 0).applyQuaternion(qTilt);

        const v0 = i * 2;
        const v1 = v0 + 1;

        positions[v0 * 3] = cx - nx;
        positions[v0 * 3 + 1] = y - halfH;
        positions[v0 * 3 + 2] = cz - nz;

        positions[v1 * 3] = cx + nx;
        positions[v1 * 3 + 1] = y + halfH;
        positions[v1 * 3 + 2] = cz + nz;

        galaxyPos[v0 * 3] = vOrb.x - vNorm.x;
        galaxyPos[v0 * 3 + 1] = vOrb.y - vNorm.y;
        galaxyPos[v0 * 3 + 2] = vOrb.z - vNorm.z;

        galaxyPos[v1 * 3] = vOrb.x + vNorm.x;
        galaxyPos[v1 * 3 + 1] = vOrb.y + vNorm.y;
        galaxyPos[v1 * 3 + 2] = vOrb.z + vNorm.z;

        uvs[v0 * 2] = t;
        uvs[v0 * 2 + 1] = 0;
        uvs[v1 * 2] = t;
        uvs[v1 * 2 + 1] = 1;

        progress[v0] = t;
        progress[v1] = t;

        if (i < segs) {
            indices.push(v0, v1, v0 + 2, v1, v1 + 2, v0 + 2);
        }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aGalaxyPos', new THREE.BufferAttribute(galaxyPos, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setAttribute('aProgress', new THREE.BufferAttribute(progress, 1));
    geo.setIndex(indices);
    return geo;
}

function buildRibbonDustGeometry(count, seed = 908172) {
    const rand = createSeededRandom(seed);
    const H = TREE_DIM.height;
    const R = TREE_DIM.radius;
    const pos = new Float32Array(count * 3);
    const gPos = new Float32Array(count * 3);
    const prog = new Float32Array(count);
    const sizes = new Float32Array(count);
    const qTilt = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.34, 0, 0.22));
    const vOrb = new THREE.Vector3();

    for (let i = 0; i < count; i++) {
        const t = i / count;
        const y = t * (H * 0.94) - H * 0.48 + (rand() - 0.5) * 0.65;
        const rad = Math.max(0.45, (R + 0.72) * Math.pow(1.0 - t, 0.92)) + (rand() - 0.5) * 0.5;
        const angle = t * TREE_DIM.ribbonTurns * Math.PI * 2 + (rand() - 0.5) * 0.14;

        pos[i * 3] = Math.cos(angle) * rad;
        pos[i * 3 + 1] = y;
        pos[i * 3 + 2] = Math.sin(angle) * rad;

        const oa = t * Math.PI * 4.0;
        const orad = 15.2 + (rand() - 0.5) * 2.8;
        vOrb.set(Math.cos(oa) * orad, (t - 0.5) * 5.0, Math.sin(oa) * orad).applyQuaternion(qTilt);
        gPos[i * 3] = vOrb.x;
        gPos[i * 3 + 1] = vOrb.y;
        gPos[i * 3 + 2] = vOrb.z;

        prog[i] = t;
        sizes[i] = 0.72 + rand() * 1.4;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aGalaxyPos', new THREE.BufferAttribute(gPos, 3));
    geo.setAttribute('aProgress', new THREE.BufferAttribute(prog, 1));
    geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    return geo;
}

function createBowGeometry() {
    const shape = new THREE.Shape();
    shape.moveTo(0, 0);
    shape.bezierCurveTo(0.25, 0.35, 0.72, 0.32, 0.65, 0);
    shape.bezierCurveTo(0.72, -0.32, 0.25, -0.35, 0, 0);
    shape.bezierCurveTo(-0.25, 0.35, -0.72, 0.32, -0.65, 0);
    shape.bezierCurveTo(-0.72, -0.32, -0.25, -0.35, 0, 0);
    const geo = new THREE.ExtrudeGeometry(shape, {
        depth: 0.12,
        bevelEnabled: true,
        bevelThickness: 0.04,
        bevelSize: 0.04,
        bevelSegments: 2,
    });
    geo.center();
    return geo;
}

function createStarGeometry() {
    const shape = new THREE.Shape();
    for (let i = 0; i < 10; i++) {
        const angle = (i * Math.PI) / 5 + Math.PI / 2;
        const r = i % 2 === 0 ? 1.68 : 0.72;
        const x = Math.cos(angle) * r;
        const y = Math.sin(angle) * r;
        if (i === 0) shape.moveTo(x, y);
        else shape.lineTo(x, y);
    }
    shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, {
        depth: 0.36,
        bevelEnabled: true,
        bevelThickness: 0.14,
        bevelSize: 0.12,
        bevelSegments: 2,
    });
    geo.center();
    return geo;
}

function createHeartPointsGeometry(count = 560, seed = 5201314) {
    const rand = createSeededRandom(seed);
    const positions = new Float32Array(count * 3);
    const ratios = new Float32Array(count);

    for (let i = 0; i < count; i++) {
        const t = rand() * Math.PI * 2;
        const fill = 0.5 + 0.5 * Math.pow(rand(), 0.45);
        const hx = 16 * Math.pow(Math.sin(t), 3);
        const hy = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
        const scale = 0.098 * fill;

        positions[i * 3] = hx * scale;
        positions[i * 3 + 1] = hy * scale + 0.15;
        positions[i * 3 + 2] = (rand() - 0.5) * 0.68 * (1.1 - fill * 0.5);
        ratios[i] = Math.min(1, Math.pow(fill, 2.0) * 0.75 + rand() * 0.25);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aRatio', new THREE.BufferAttribute(ratios, 1));
    return geo;
}

function buildGpuSnowGeometry(count, area = { x: 42, y: 36, z: 36 }, seed = 778899) {
    const rand = createSeededRandom(seed);
    const positions = new Float32Array(count * 3);
    const sizes = new Float32Array(count);
    const phases = new Float32Array(count);
    const speeds = new Float32Array(count);

    for (let i = 0; i < count; i++) {
        positions[i * 3] = (rand() - 0.5) * area.x;
        positions[i * 3 + 1] = (rand() - 0.5) * area.y;
        positions[i * 3 + 2] = (rand() - 0.5) * area.z;
        sizes[i] = 0.55 + rand() * 1.45;
        phases[i] = rand();
        speeds[i] = 1.9 + rand() * 3.4;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geo.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));
    return geo;
}

/* ============================================================================
 * 8 张精致圣诞程序化纪念拍立得画布绘制
 * ========================================================================== */

const MEMORY_CARD_SPECS = [
    {
        title: '雪夜木屋',
        wish: '暖灯映初雪，冬夜常平安',
        tag: 'NOEL · 01',
        palette: ['#0b1e2d', '#1c3f57', '#f7b955'],
        kind: 'cabin',
    },
    {
        title: '圣诞集市',
        wish: '热酒与姜饼，人间皆星火',
        tag: 'NOEL · 02',
        palette: ['#1b1326', '#4a243b', '#ffcf70'],
        kind: 'market',
    },
    {
        title: '松林极光',
        wish: '抬头见极光，所愿皆如期',
        tag: 'NOEL · 03',
        palette: ['#071821', '#14594c', '#7ef2c8'],
        kind: 'aurora',
    },
    {
        title: '炉火热可可',
        wish: '捧一杯暖意，敬此刻相逢',
        tag: 'NOEL · 04',
        palette: ['#24110c', '#632818', '#ffb35c'],
        kind: 'cocoa',
    },
    {
        title: '午夜冰湖',
        wish: '星河落冰面，万事胜意来',
        tag: 'NOEL · 05',
        palette: ['#091a30', '#1f4e78', '#b8e8ff'],
        kind: 'rink',
    },
    {
        title: '雪山列车',
        wish: '穿越漫长冬夜，驶向温柔春风',
        tag: 'NOEL · 06',
        palette: ['#10182b', '#2b3d63', '#ffd88a'],
        kind: 'train',
    },
    {
        title: '平安夜烟火',
        wish: '万千星火盛放，照亮整年晴朗',
        tag: 'NOEL · 07',
        palette: ['#120c21', '#2c1d4a', '#ffe082'],
        kind: 'fireworks',
    },
    {
        title: '雪夜提灯',
        wish: '提一盏星灯，岁岁常相伴',
        tag: 'NOEL · 08',
        palette: ['#0c201d', '#1f473e', '#ffcf7d'],
        kind: 'lantern',
    },
];

function createPolaroidCardTexture(spec, maxAnisotropy = 4) {
    const W = 540;
    const H = 648;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d', { colorSpace: 'srgb' });

    // 暖米美术胶片相纸底色
    const paperGrad = ctx.createLinearGradient(0, 0, W, H);
    paperGrad.addColorStop(0, '#f1e9da');
    paperGrad.addColorStop(0.55, '#e8decb');
    paperGrad.addColorStop(1, '#dbd0b8');
    ctx.fillStyle = paperGrad;
    ctx.fillRect(0, 0, W, H);

    // 细香槟金内框线 + 胶片角标
    ctx.strokeStyle = 'rgba(176, 138, 66, 0.56)';
    ctx.lineWidth = 3.5;
    ctx.strokeRect(10, 10, W - 20, H - 20);

    const padX = 28;
    const padTop = 28;
    const boxW = W - padX * 2;
    const boxH = 448;

    // 画面剪裁区
    ctx.save();
    ctx.beginPath();
    ctx.rect(padX, padTop, boxW, boxH);
    ctx.clip();
    ctx.translate(padX, padTop);

    // 1. 天空渐变
    const sky = ctx.createLinearGradient(0, 0, 0, boxH);
    sky.addColorStop(0, spec.palette[0]);
    sky.addColorStop(0.68, spec.palette[1]);
    sky.addColorStop(1, '#081018');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, boxW, boxH);

    // 2. 夜空星点
    for (let i = 0; i < 68; i++) {
        const sx = (Math.sin(i * 127.1 + spec.title.length * 3.1) * 0.5 + 0.5) * boxW;
        const sy = (Math.cos(i * 311.7 + i) * 0.5 + 0.5) * boxH * 0.62;
        const r = 0.7 + (i % 3) * 0.65;
        ctx.fillStyle = `rgba(255,250,235,${0.32 + (i % 5) * 0.14})`;
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.fill();
    }

    // 3. 主题光影（极光 / 烟火 / 暖晕）
    if (spec.kind === 'aurora') {
        const ag = ctx.createLinearGradient(0, 45, boxW, 210);
        ag.addColorStop(0, 'rgba(72,245,190,0)');
        ag.addColorStop(0.35, 'rgba(72,245,190,0.52)');
        ag.addColorStop(0.7, 'rgba(130,210,255,0.45)');
        ag.addColorStop(1, 'rgba(130,210,255,0)');
        ctx.fillStyle = ag;
        ctx.beginPath();
        ctx.moveTo(0, 185);
        ctx.bezierCurveTo(130, 45, 310, 210, boxW, 85);
        ctx.lineTo(boxW, 225);
        ctx.bezierCurveTo(310, 280, 150, 145, 0, 250);
        ctx.closePath();
        ctx.fill();
    } else if (spec.kind === 'fireworks') {
        [
            [140, 130, 74],
            [328, 108, 86],
            [236, 180, 56],
        ].forEach(([cx, cy, rad]) => {
            for (let a = 0; a < 24; a++) {
                const ang = (a / 24) * Math.PI * 2;
                ctx.strokeStyle = a % 2 === 0 ? 'rgba(255,226,138,0.88)' : 'rgba(255,176,198,0.78)';
                ctx.lineWidth = 2;
                ctx.beginPath();
                ctx.moveTo(cx, cy);
                ctx.lineTo(cx + Math.cos(ang) * rad, cy + Math.sin(ang) * rad);
                ctx.stroke();
            }
        });
    } else {
        const glow = ctx.createRadialGradient(boxW * 0.5, boxH * 0.56, 12, boxW * 0.5, boxH * 0.56, 195);
        glow.addColorStop(0, spec.palette[2] + 'bb');
        glow.addColorStop(0.5, spec.palette[2] + '2b');
        glow.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = glow;
        ctx.fillRect(0, 0, boxW, boxH);
    }

    // 4. 远山与雪坡
    ctx.fillStyle = '#0d1d27';
    ctx.beginPath();
    ctx.moveTo(0, 326);
    ctx.quadraticCurveTo(122, 245, 244, 308);
    ctx.quadraticCurveTo(368, 228, boxW, 302);
    ctx.lineTo(boxW, boxH);
    ctx.lineTo(0, boxH);
    ctx.closePath();
    ctx.fill();

    const snowGrad = ctx.createLinearGradient(0, 318, 0, boxH);
    snowGrad.addColorStop(0, '#d2e4f0');
    snowGrad.addColorStop(1, '#8ea9be');
    ctx.fillStyle = snowGrad;
    ctx.beginPath();
    ctx.moveTo(0, 342);
    ctx.quadraticCurveTo(boxW * 0.5, 308, boxW, 348);
    ctx.lineTo(boxW, boxH);
    ctx.lineTo(0, boxH);
    ctx.closePath();
    ctx.fill();

    // 5. 剪影松树
    const drawPine = (x, baseY, h) => {
        ctx.fillStyle = '#091d1b';
        for (let k = 0; k < 3; k++) {
            const topY = baseY - h + k * (h * 0.24);
            const botY = topY + h * 0.44;
            const halfW = (k + 1.1) * h * 0.16;
            ctx.beginPath();
            ctx.moveTo(x, topY);
            ctx.lineTo(x - halfW, botY);
            ctx.lineTo(x + halfW, botY);
            ctx.closePath();
            ctx.fill();
        }
    };
    [42, 86, 124, 372, 418, 454].forEach((px, idx) =>
        drawPine(px, 360 + (idx % 2) * 8, 76 + (idx % 3) * 28)
    );

    // 6. 中景主体
    if (spec.kind === 'cabin' || spec.kind === 'cocoa' || spec.kind === 'market') {
        const cx = boxW * 0.5;
        const cy = 348;
        ctx.fillStyle = '#2d1c16';
        ctx.fillRect(cx - 72, cy - 60, 144, 64);
        ctx.fillStyle = '#eef5fa';
        ctx.beginPath();
        ctx.moveTo(cx - 88, cy - 58);
        ctx.lineTo(cx, cy - 116);
        ctx.lineTo(cx + 88, cy - 58);
        ctx.closePath();
        ctx.fill();
        ctx.shadowColor = '#ffb74d';
        ctx.shadowBlur = 24;
        ctx.fillStyle = '#ffe082';
        ctx.fillRect(cx - 46, cy - 40, 28, 26);
        ctx.fillRect(cx + 18, cy - 40, 28, 26);
        ctx.fillRect(cx - 10, cy - 34, 20, 38);
        ctx.shadowBlur = 0;
    } else if (spec.kind === 'train') {
        ctx.fillStyle = '#1b2638';
        ctx.fillRect(88, 298, 308, 44);
        ctx.shadowColor = '#ffd573';
        ctx.shadowBlur = 18;
        ctx.fillStyle = '#ffe599';
        for (let wx = 104; wx < 375; wx += 36) {
            ctx.fillRect(wx, 309, 22, 17);
        }
        ctx.shadowBlur = 0;
    } else {
        drawPine(boxW * 0.5, 366, 168);
        ctx.shadowColor = '#ffd670';
        ctx.shadowBlur = 16;
        ctx.fillStyle = '#ffec9e';
        for (let k = 0; k < 24; k++) {
            const p = k / 24;
            const ly = 352 - p * 138;
            const lx = boxW * 0.5 + Math.sin(p * 18) * (46 * (1 - p));
            ctx.beginPath();
            ctx.arc(lx, ly, 3.2, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.shadowBlur = 0;
    }

    // 7. 前景雪花与柔和星芒
    ctx.fillStyle = 'rgba(255,255,255,0.78)';
    for (let i = 0; i < 46; i++) {
        const fx = (Math.sin(i * 89.3 + 4) * 0.5 + 0.5) * boxW;
        const fy = (Math.cos(i * 41.7 + 2) * 0.5 + 0.5) * boxH;
        ctx.beginPath();
        ctx.arc(fx, fy, 1.3 + (i % 3) * 0.9, 0, Math.PI * 2);
        ctx.fill();
    }

    // 胶片编号角标
    ctx.fillStyle = 'rgba(255, 245, 220, 0.72)';
    ctx.font = '600 16px ui-monospace, "SF Mono", Menlo, monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillText(spec.tag, boxW - 14, boxH - 12);

    ctx.restore();

    // 画框内沿细暗边增强胶片质感
    ctx.strokeStyle = 'rgba(30, 22, 14, 0.22)';
    ctx.lineWidth = 2;
    ctx.strokeRect(padX, padTop, boxW, boxH);

    // 底部拍立得手写感标题 + 祝福短句
    const footerTop = padTop + boxH;
    ctx.fillStyle = '#271e15';
    ctx.font = '600 32px "Noto Serif SC", "Songti SC", "PingFang SC", Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(spec.title, W * 0.5, footerTop + 58);

    ctx.fillStyle = '#6f5c43';
    ctx.font = '400 20px "Noto Serif SC", "PingFang SC", serif';
    ctx.fillText(spec.wish, W * 0.5, footerTop + 108);

    // 两侧小星芒装饰
    ctx.fillStyle = 'rgba(176, 138, 66, 0.65)';
    ctx.font = '400 18px serif';
    ctx.fillText('✦', W * 0.5 - 165, footerTop + 58);
    ctx.fillText('✦', W * 0.5 + 165, footerTop + 58);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = Math.min(8, maxAnisotropy);
    tex.needsUpdate = true;
    return tex;
}

function makeWordSprite(text, glowHex) {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');

    ctx.clearRect(0, 0, 512, 128);
    ctx.font = '600 54px "Noto Serif SC", "Cinzel", "Songti SC", serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = glowHex;
    ctx.shadowBlur = 24;
    ctx.fillStyle = '#fff9ee';
    ctx.fillText(text, 256, 64);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.SpriteMaterial({
        map: tex,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(6.4, 1.6, 1);
    return sprite;
}

/* ============================================================================
 * 树顶、装饰球与礼盒构造器（复用共享几何体）
 * ========================================================================== */

function buildTopperRig(shared, kind, theme) {
    const group = new THREE.Group();
    const primary = theme.ribbonPrimary || '#ffe184';
    const secondary = theme.ribbonSecondary || '#ff5ce6';
    const sparkle = theme.treeColors?.sparkle || '#ffffff';

    if (kind === 'star') {
        const mat = new THREE.MeshStandardMaterial({
            color: new THREE.Color(sparkle).lerp(new THREE.Color(primary), 0.55),
            emissive: new THREE.Color(primary),
            emissiveIntensity: 1.45,
            metalness: 0.88,
            roughness: 0.1,
        });
        const mesh = new THREE.Mesh(shared.starGeo, mat);
        group.add(mesh);
        group.userData = { kind: 'star', mesh, mat };
    } else if (kind === 'diamond') {
        const coreMat = new THREE.MeshStandardMaterial({
            color: 0xffffff,
            emissive: new THREE.Color(primary),
            emissiveIntensity: 1.45,
            roughness: 0.12,
            metalness: 0.72,
        });
        const core = new THREE.Mesh(shared.diamondCoreGeo, coreMat);
        group.add(core);

        const wireMat = new THREE.MeshBasicMaterial({
            color: new THREE.Color(secondary),
            wireframe: true,
            transparent: true,
            opacity: 0.74,
            blending: THREE.AdditiveBlending,
        });
        const wire = new THREE.Mesh(shared.diamondWireGeo, wireMat);
        group.add(wire);

        const ringMat1 = new THREE.MeshBasicMaterial({
            color: new THREE.Color(primary),
            transparent: true,
            opacity: 0.86,
            blending: THREE.AdditiveBlending,
        });
        const ring1 = new THREE.Mesh(shared.diamondRingGeo, ringMat1);
        ring1.rotation.x = Math.PI * 0.38;
        group.add(ring1);

        const ringMat2 = new THREE.MeshBasicMaterial({
            color: new THREE.Color(secondary),
            transparent: true,
            opacity: 0.76,
            blending: THREE.AdditiveBlending,
        });
        const ring2 = new THREE.Mesh(shared.diamondRingGeo, ringMat2);
        ring2.rotation.x = -Math.PI * 0.34;
        ring2.rotation.y = Math.PI * 0.4;
        group.add(ring2);

        group.userData = { kind: 'diamond', coreMat, wireMat, ringMat1, ringMat2, ring1, ring2 };
    } else if (kind === 'snowflake') {
        const mat = new THREE.MeshStandardMaterial({
            color: 0xffffff,
            emissive: new THREE.Color(primary),
            emissiveIntensity: 1.05,
            metalness: 0.42,
            roughness: 0.14,
        });
        const core = new THREE.Mesh(shared.snowflakeCoreGeo, mat);
        group.add(core);

        for (let i = 0; i < 6; i++) {
            const armWrap = new THREE.Group();
            armWrap.rotation.z = (i * Math.PI) / 3;

            const arm = new THREE.Mesh(shared.snowflakeArmGeo, mat);
            arm.position.y = 1.02;
            armWrap.add(arm);

            const b1 = new THREE.Mesh(shared.snowflakeBarbGeo, mat);
            b1.position.set(0.28, 1.32, 0);
            b1.rotation.z = -0.78;
            armWrap.add(b1);

            const b2 = new THREE.Mesh(shared.snowflakeBarbGeo, mat);
            b2.position.set(-0.28, 1.32, 0);
            b2.rotation.z = 0.78;
            armWrap.add(b2);

            const b3 = new THREE.Mesh(shared.snowflakeBarbGeo, mat);
            b3.scale.setScalar(0.68);
            b3.position.set(0.2, 0.85, 0);
            b3.rotation.z = -0.78;
            armWrap.add(b3);

            const b4 = new THREE.Mesh(shared.snowflakeBarbGeo, mat);
            b4.scale.setScalar(0.68);
            b4.position.set(-0.2, 0.85, 0);
            b4.rotation.z = 0.78;
            armWrap.add(b4);

            group.add(armWrap);
        }
        group.userData = { kind: 'snowflake', mat };
    } else {
        // 'heart' 立体粒子汇聚发光爱心（着色器动态配色，可随主题实时换色）
        const heartMat = new THREE.ShaderMaterial({
            vertexShader: /* glsl */ `
                attribute float aRatio;
                uniform float uPixelRatio;
                uniform float uPointScale;
                varying float vRatio;
                void main() {
                    vRatio = aRatio;
                    vec4 mv = modelViewMatrix * vec4(position, 1.0);
                    gl_PointSize = clamp(0.28 * uPointScale * uPixelRatio * (195.0 / max(1.0, -mv.z)), 1.5, 18.0);
                    gl_Position = projectionMatrix * mv;
                }
            `,
            fragmentShader: /* glsl */ `
                uniform vec3 uColorA;
                uniform vec3 uColorB;
                uniform sampler2D uMap;
                varying float vRatio;
                void main() {
                    vec4 tex = texture2D(uMap, gl_PointCoord);
                    if (tex.a < 0.02) discard;
                    vec3 col = mix(uColorA, uColorB, vRatio);
                    gl_FragColor = vec4(col * 1.15, tex.a * 0.95);
                }
            `,
            uniforms: {
                uColorA: { value: new THREE.Color(primary) },
                uColorB: { value: new THREE.Color(sparkle) },
                uMap: { value: shared.flareTex },
                uPixelRatio: { value: 1 },
                uPointScale: { value: 1 },
            },
            transparent: true,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
        });
        const pts = new THREE.Points(shared.heartPtsGeo, heartMat);
        group.add(pts);
        group.userData = { kind: 'heart', heartMat };
    }

    return group;
}

function getThemeOrnamentPalette(theme) {
    const id = theme.id;
    if (id === 'champagne') {
        return {
            gold: 0xf7d67e,
            goldEmissive: 0x6b4b0e,
            accent: 0xd99b2e,
            accentEmissive: 0x4f3006,
            pearl: 0xfff8e7,
            pearlEmissive: 0x5c4f35,
            bow: 0xfff1cc,
        };
    }
    if (id === 'velvet') {
        return {
            gold: 0xffd27d,
            goldEmissive: 0x664010,
            accent: 0xc92038,
            accentEmissive: 0x4a0611,
            pearl: 0xfff1e0,
            pearlEmissive: 0x543e2d,
            bow: 0xffe4b0,
        };
    }
    return {
        gold: new THREE.Color(theme.ribbonPrimary || '#f4c96b').getHex(),
        goldEmissive: 0x5c3e08,
        accent: new THREE.Color(theme.ribbonSecondary || '#c93535').getHex(),
        accentEmissive: 0x3b0508,
        pearl: 0xfff8eb,
        pearlEmissive: 0x4f4638,
        bow: 0xfff0d4,
    };
}

function getThemeGiftPalette(theme) {
    const id = theme.id;
    if (id === 'sakura') {
        return [
            { box: 0xd9689a, rib: 0xfff0f6 },
            { box: 0xf7dce8, rib: 0xe85a98 },
            { box: 0x9e3b68, rib: 0xffcce0 },
            { box: 0xffb3d1, rib: 0xffffff },
        ];
    }
    if (id === 'mochi' || id === 'moonlight') {
        return [
            { box: 0xe6cfa3, rib: 0x6e9c8d },
            { box: 0x6e9c8d, rib: 0xfff5d6 },
            { box: 0xc79e63, rib: 0xf5efe4 },
            { box: 0x2d4a3f, rib: 0xe6cfa3 },
        ];
    }
    if (id === 'champagne') {
        return [
            { box: 0xc99732, rib: 0xfff4cc },
            { box: 0x2b2011, rib: 0xf5c85c },
            { box: 0xf5e5c0, rib: 0xb8821d },
            { box: 0x7d5818, rib: 0xffe599 },
        ];
    }
    if (id === 'velvet') {
        return [
            { box: 0xb51c35, rib: 0xffd27d },
            { box: 0xf5e6d0, rib: 0xb81f35 },
            { box: 0x6b1020, rib: 0xffe09c },
            { box: 0xd9a148, rib: 0xfff2d6 },
        ];
    }
    return [
        { box: 0xb8242a, rib: 0xf4cf76 },
        { box: 0xf4e8d1, rib: 0xc22b2b },
        { box: 0x165947, rib: 0xf2c86b },
        { box: 0xd9a84e, rib: 0xfff3d6 },
    ];
}

function makeGiftBox(shared, w, h, d, boxColor, ribbonColor) {
    const g = new THREE.Group();
    const boxMat = new THREE.MeshStandardMaterial({
        color: boxColor,
        roughness: 0.34,
        metalness: 0.24,
        emissive: boxColor,
        emissiveIntensity: 0.16,
    });
    const ribMat = new THREE.MeshStandardMaterial({
        color: ribbonColor,
        roughness: 0.2,
        metalness: 0.72,
        emissive: ribbonColor,
        emissiveIntensity: 0.24,
    });

    const body = new THREE.Mesh(shared.unitBoxGeo, boxMat);
    body.scale.set(w, h, d);

    const rib1 = new THREE.Mesh(shared.unitBoxGeo, ribMat);
    rib1.scale.set(w + 0.06, h + 0.05, d * 0.16);

    const rib2 = new THREE.Mesh(shared.unitBoxGeo, ribMat);
    rib2.scale.set(w * 0.16, h + 0.05, d + 0.06);

    const bow = new THREE.Mesh(shared.bowGeo, ribMat);
    bow.position.y = h * 0.5 + 0.16;
    bow.scale.setScalar(Math.min(w, d) * 0.42);
    bow.rotation.x = Math.PI * 0.22;

    g.add(body, rib1, rib2, bow);
    g.userData = { boxMat, ribMat };
    return g;
}

/* ============================================================================
 * NoelShowcaseEngine 主类
 * ========================================================================== */

export class NoelShowcaseEngine {
    constructor(canvasEl, themes = []) {
        if (!canvasEl) {
            throw new Error('[NoelShowcaseEngine] 缺少 canvas 元素');
        }
        this.canvas = canvasEl;
        this.themes = Array.isArray(themes) ? themes : Object.values(themes || {});
        this.themeMap = Object.fromEntries(this.themes.map((t) => [t.id, t]));
        this.isMobileOrTablet = detectMobileOrTablet();

        this.viewMode = 'grid'; // 'grid' | 'stage'
        this.landscapeRotated = false;
        this.stageThemeId = this.themes[0]?.id || 'cyber';
        this.gridSlots = [];
        this.disposed = false;
        this.contextLost = false;
        this.rafId = 0;

        this.clock = new THREE.Clock();
        this.elapsed = 0;
        this.canvasWidth = 0;
        this.canvasHeight = 0;
        this.activePixelRatio = 1;

        this.stageState = {
            interactionMode: 'TREE', // 'TREE' | 'GALAXY' | 'MEMORY' | 'GREETINGS'
            expansion: 0,
            targetExpansion: 0,
            turboSpin: false,
            userControllingCamera: false,
            rotationX: 0,
            rotationY: 0,
            hand: { detected: false, nx: 0, ny: 0 },
            activeCardIndex: 0,
            rippleProgress: 0,
            rippleActive: false,
            snowBurstBoost: 0,
            celebrationPulse: 0,
        };

        // 复用临时对象，避免渲染循环 GC
        this._tmpVec = new THREE.Vector3();
        this._tmpTarget = new THREE.Vector3();
        this._tmpScale = new THREE.Vector3();
        this._camForward = new THREE.Vector3();
        this._camUp = new THREE.Vector3();
        this._focusWorld = new THREE.Vector3();
        this._invMatrix = new THREE.Matrix4();
        this._parentQuat = new THREE.Quaternion();
        this._targetLocalQuat = new THREE.Quaternion();

        this._initRenderer();
        this._initSharedResources();
        this._initGridScenes();
        this._initStageScene();
        this._bindEvents();
        this._syncRendererSize(true);

        // 默认进入宫格态：关闭舞台控制
        this.stageControls.enabled = false;
        this.setStageTheme(this.stageThemeId);

        this._animate = this._animate.bind(this);
        this.rafId = requestAnimationFrame(this._animate);
    }

    /* ------------------------------------------------------------------------
     * 初始化唯一 WebGLRenderer 与共享资源
     * ---------------------------------------------------------------------- */

    _initRenderer() {
        this.renderer = new THREE.WebGLRenderer({
            canvas: this.canvas,
            antialias: true,
            alpha: true,
            powerPreference: 'high-performance',
            preserveDrawingBuffer: false,
        });
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this.renderer.toneMappingExposure = 1.08;
        this.renderer.outputColorSpace = THREE.SRGBColorSpace;
        this.renderer.autoClear = false;
        this._updatePixelRatio();
    }

    _computeTargetPixelRatio() {
        const raw = Math.min(window.devicePixelRatio || 1, 2);
        if (this.isMobileOrTablet) {
            return this.viewMode === 'grid' ? Math.min(raw, 1.5) : Math.min(raw, 1.75);
        }
        return raw;
    }

    _updatePixelRatio() {
        const nextPr = this._computeTargetPixelRatio();
        if (Math.abs(nextPr - this.activePixelRatio) > 0.001) {
            this.activePixelRatio = nextPr;
            this.renderer.setPixelRatio(nextPr);
            this._syncShaderPixelRatio();
        }
    }

    _syncShaderPixelRatio() {
        const pr = this.activePixelRatio;
        if (this.gridItems) {
            for (const item of this.gridItems.values()) {
                item.pineMat.uniforms.uPixelRatio.value = pr;
                item.ribbonDustMat.uniforms.uPixelRatio.value = pr;
                item.snowMat.uniforms.uPixelRatio.value = pr;
                if (item.topperRig.userData?.heartMat) {
                    item.topperRig.userData.heartMat.uniforms.uPixelRatio.value = pr;
                }
            }
        }
        if (this.stage) {
            this.stage.pineMat.uniforms.uPixelRatio.value = pr;
            this.stage.ribbonDustMat.uniforms.uPixelRatio.value = pr;
            this.stage.snowMat.uniforms.uPixelRatio.value = pr;
            this.stage.starMat.uniforms.uPixelRatio.value = pr;
            if (this.stage.toppers.heart?.userData?.heartMat) {
                this.stage.toppers.heart.userData.heartMat.uniforms.uPixelRatio.value = pr;
            }
        }
    }

    _initSharedResources() {
        const floorGeo = new THREE.PlaneGeometry(66, 66, 1, 1);
        floorGeo.rotateX(-Math.PI / 2);

        const diamondCoreGeo = new THREE.OctahedronGeometry(1.05, 0);
        diamondCoreGeo.scale(0.88, 1.38, 0.88);
        const diamondWireGeo = new THREE.OctahedronGeometry(1.22, 0);
        diamondWireGeo.scale(0.92, 1.44, 0.92);

        this.shared = {
            flareTex: createFlareTexture(),
            skyQuadGeo: new THREE.PlaneGeometry(2, 2),
            floorGeo,
            // 宫格共享松针（约 3400 粒）+ 丝带 + 飘雪
            gridPineGeo: buildPineGeometry(3400, 10247),
            gridRibbonGeo1: buildRibbonGeometry({
                phaseOffset: 0,
                width: 0.56,
                turns: TREE_DIM.ribbonTurns,
                orbitRadius: 15.2,
                tiltX: 0.34,
                tiltZ: 0.22,
                segs: 140,
            }),
            gridRibbonGeo2: buildRibbonGeometry({
                phaseOffset: Math.PI,
                width: 0.38,
                turns: TREE_DIM.ribbonTurns - 0.5,
                orbitRadius: 17.8,
                tiltX: -0.38,
                tiltZ: -0.25,
                segs: 120,
            }),
            gridRibbonDustGeo: buildRibbonDustGeometry(260, 44321),
            gridSnowGeo: buildGpuSnowGeometry(130, { x: 38, y: 34, z: 32 }, 55123),
            // 共享装饰与树顶几何体
            ornamentSphereGeo: new THREE.SphereGeometry(0.36, 16, 16),
            ornamentPearlGeo: new THREE.SphereGeometry(0.3, 14, 14),
            bowGeo: createBowGeometry(),
            unitBoxGeo: new THREE.BoxGeometry(1, 1, 1),
            starGeo: createStarGeometry(),
            diamondCoreGeo,
            diamondWireGeo,
            diamondRingGeo: new THREE.TorusGeometry(1.65, 0.048, 8, 42),
            snowflakeCoreGeo: new THREE.OctahedronGeometry(0.42, 0),
            snowflakeArmGeo: new THREE.CylinderGeometry(0.055, 0.085, 2.05, 6),
            snowflakeBarbGeo: new THREE.CylinderGeometry(0.035, 0.048, 0.68, 5),
            heartPtsGeo: createHeartPointsGeometry(560, 5201314),
            polaroidBoxGeo: new THREE.BoxGeometry(1.9, 2.28, 0.06),
        };
    }

    /* ------------------------------------------------------------------------
     * 初始化 8 棵宫格预览场景（共享核心 BufferGeometry，各自独立主题材质与造型）
     * ---------------------------------------------------------------------- */

    _initGridScenes() {
        this.gridItems = new Map();

        this.themes.forEach((theme, idx) => {
            const scene = new THREE.Scene();
            scene.fog = new THREE.FogExp2(theme.fog || '#05060c', (theme.fogDensity || 0.0075) * 0.92);

            const camera = new THREE.PerspectiveCamera(40, 1, 0.5, 220);
            camera.position.set(0, 1.4, 42);
            camera.lookAt(0, 0.4, 0);

            // 径向星夜渐变穹顶
            const skyMat = new THREE.ShaderMaterial({
                vertexShader: SKY_VERT,
                fragmentShader: SKY_FRAG,
                uniforms: {
                    uCenterColor: { value: new THREE.Color(theme.bgCenter || '#141428') },
                    uEdgeColor: { value: new THREE.Color(theme.bgEdge || '#04040a') },
                },
                depthWrite: false,
                depthTest: false,
            });
            const skyMesh = new THREE.Mesh(this.shared.skyQuadGeo, skyMat);
            skyMesh.frustumCulled = false;
            skyMesh.renderOrder = -1000;
            scene.add(skyMesh);

            // 轻量三点照明（保证金属装饰球、礼盒和 3D 树顶高光立体）
            scene.add(new THREE.AmbientLight(0xffffff, 0.72));
            const keyLight = new THREE.DirectionalLight(theme.ribbonPrimary || '#ffe0a3', 2.2);
            keyLight.position.set(18, 28, 26);
            scene.add(keyLight);
            const rimLight = new THREE.DirectionalLight(theme.treeColors?.mid || '#66b8ff', 1.5);
            rimLight.position.set(-20, 14, -18);
            scene.add(rimLight);

            const mainGroup = new THREE.Group();
            mainGroup.position.y = 0.6;
            scene.add(mainGroup);

            const innerLight = new THREE.PointLight(theme.treeColors?.sparkle || '#ffffff', 2.4, 28);
            innerLight.position.set(0, 2.0, 0);
            mainGroup.add(innerLight);

            // 地面同心星环光晕圆盘
            const floorMat = new THREE.ShaderMaterial({
                vertexShader: FLOOR_VERT,
                fragmentShader: FLOOR_FRAG,
                uniforms: {
                    uTime: { value: 0 },
                    uRipple: { value: 0 },
                    uExpansion: { value: 0 },
                    uFloorColor: { value: new THREE.Color(theme.floorColor || '#1e3a5f') },
                    uRingColor: { value: new THREE.Color(theme.floorRingColor || '#ffe184') },
                },
                transparent: true,
                depthWrite: false,
                blending: THREE.AdditiveBlending,
            });
            const floorMesh = new THREE.Mesh(this.shared.floorGeo, floorMat);
            floorMesh.position.y = -TREE_DIM.height * 0.5 - 0.15;
            scene.add(floorMesh);

            // 多层垂枝松针点云（共享 gridPineGeo）
            const pineMat = new THREE.ShaderMaterial({
                vertexShader: PINE_VERT,
                fragmentShader: PINE_FRAG,
                uniforms: {
                    uTime: { value: 0 },
                    uPixelRatio: { value: this.activePixelRatio },
                    uPointScale: { value: 0.75 },
                    uExpansion: { value: 0 },
                    uPulse: { value: 0 },
                    uDensityGain: { value: 1.72 },
                    uColorCore: { value: new THREE.Color(theme.treeColors.core) },
                    uColorMid: { value: new THREE.Color(theme.treeColors.mid) },
                    uColorTip: { value: new THREE.Color(theme.treeColors.tip) },
                    uColorSparkle: { value: new THREE.Color(theme.treeColors.sparkle) },
                },
                transparent: true,
                depthWrite: false,
                blending: THREE.AdditiveBlending,
            });
            const pinePoints = new THREE.Points(this.shared.gridPineGeo, pineMat);
            pinePoints.frustumCulled = false;
            mainGroup.add(pinePoints);

            // 主副双条发光螺旋丝带
            const ribbonPrimaryMat = new THREE.ShaderMaterial({
                vertexShader: RIBBON_VERT,
                fragmentShader: RIBBON_FRAG,
                uniforms: {
                    uColor: { value: new THREE.Color(theme.ribbonPrimary) },
                    uTime: { value: 0 },
                    uExpansion: { value: 0 },
                    uOpacity: { value: 0.94 },
                    uPulse: { value: 0 },
                },
                transparent: true,
                depthWrite: false,
                side: THREE.DoubleSide,
                blending: THREE.AdditiveBlending,
            });
            const ribbon1 = new THREE.Mesh(this.shared.gridRibbonGeo1, ribbonPrimaryMat);
            ribbon1.frustumCulled = false;
            mainGroup.add(ribbon1);

            let ribbonSecondaryMat = null;
            if (theme.ribbonSecondaryVisible) {
                ribbonSecondaryMat = new THREE.ShaderMaterial({
                    vertexShader: RIBBON_VERT,
                    fragmentShader: RIBBON_FRAG,
                    uniforms: {
                        uColor: { value: new THREE.Color(theme.ribbonSecondary) },
                        uTime: { value: 0 },
                        uExpansion: { value: 0 },
                        uOpacity: { value: 0.86 },
                        uPulse: { value: 0 },
                    },
                    transparent: true,
                    depthWrite: false,
                    side: THREE.DoubleSide,
                    blending: THREE.AdditiveBlending,
                });
                const ribbon2 = new THREE.Mesh(this.shared.gridRibbonGeo2, ribbonSecondaryMat);
                ribbon2.frustumCulled = false;
                mainGroup.add(ribbon2);
            }

            // 丝带伴生星尘
            const ribbonDustMat = new THREE.ShaderMaterial({
                vertexShader: RIBBON_DUST_VERT,
                fragmentShader: RIBBON_DUST_FRAG,
                uniforms: {
                    uColor: { value: new THREE.Color(theme.ribbonPrimary) },
                    uExpansion: { value: 0 },
                    uTime: { value: 0 },
                    uPixelRatio: { value: this.activePixelRatio },
                    uPointScale: { value: 0.72 },
                },
                transparent: true,
                depthWrite: false,
                blending: THREE.AdditiveBlending,
            });
            const ribbonDust = new THREE.Points(this.shared.gridRibbonDustGeo, ribbonDustMat);
            ribbonDust.frustumCulled = false;
            mainGroup.add(ribbonDust);

            // 真实 3D 发光树顶 + 光晕精灵
            const topperGroup = new THREE.Group();
            topperGroup.position.set(0, TREE_DIM.height * 0.5 + 1.35, 0);
            mainGroup.add(topperGroup);

            const topperRig = buildTopperRig(this.shared, theme.topper || 'star', theme);
            if (topperRig.userData?.heartMat) {
                topperRig.userData.heartMat.uniforms.uPixelRatio.value = this.activePixelRatio;
            }
            topperGroup.add(topperRig);

            const flareMat = new THREE.SpriteMaterial({
                map: this.shared.flareTex,
                color: new THREE.Color(theme.treeColors.sparkle || theme.ribbonPrimary),
                transparent: true,
                opacity: 0.54,
                blending: THREE.AdditiveBlending,
                depthWrite: false,
            });
            const topperFlare = new THREE.Sprite(flareMat);
            topperFlare.scale.set(4.8, 4.8, 1);
            topperGroup.add(topperFlare);

            // 按主题显隐装饰球（InstancedMesh）
            const extraMaterials = [skyMat, floorMat, pineMat, ribbonPrimaryMat, ribbonDustMat, flareMat];
            if (ribbonSecondaryMat) extraMaterials.push(ribbonSecondaryMat);

            if (theme.ornamentsVisible) {
                const pal = getThemeOrnamentPalette(theme);
                const rand = createSeededRandom(7001 + idx * 131);
                const specs = [
                    {
                        count: 34,
                        geo: this.shared.ornamentSphereGeo,
                        mat: new THREE.MeshStandardMaterial({
                            color: pal.gold,
                            metalness: 0.9,
                            roughness: 0.14,
                            emissive: pal.goldEmissive,
                            emissiveIntensity: 0.4,
                        }),
                    },
                    {
                        count: 22,
                        geo: this.shared.ornamentSphereGeo,
                        mat: new THREE.MeshStandardMaterial({
                            color: pal.accent,
                            metalness: 0.35,
                            roughness: 0.18,
                            emissive: pal.accentEmissive,
                            emissiveIntensity: 0.35,
                        }),
                    },
                    {
                        count: 16,
                        geo: this.shared.ornamentPearlGeo,
                        mat: new THREE.MeshStandardMaterial({
                            color: pal.pearl,
                            metalness: 0.35,
                            roughness: 0.2,
                            emissive: pal.pearlEmissive,
                            emissiveIntensity: 0.3,
                        }),
                    },
                ];
                const dummy = new THREE.Object3D();
                for (const spec of specs) {
                    extraMaterials.push(spec.mat);
                    const inst = new THREE.InstancedMesh(spec.geo, spec.mat, spec.count);
                    inst.frustumCulled = false;
                    for (let i = 0; i < spec.count; i++) {
                        const hNorm = 0.08 + Math.pow(rand(), 0.9) * 0.82;
                        const y = hNorm * TREE_DIM.height - TREE_DIM.height * 0.5;
                        const rad = Math.max(0.65, TREE_DIM.radius * Math.pow(1.0 - hNorm, 0.94)) * (0.8 + rand() * 0.24);
                        const angle = rand() * Math.PI * 2;
                        dummy.position.set(Math.cos(angle) * rad, y, Math.sin(angle) * rad);
                        dummy.rotation.set(rand() * 3, rand() * 6, rand() * 3);
                        dummy.scale.setScalar(0.75 + rand() * 0.55);
                        dummy.updateMatrix();
                        inst.setMatrixAt(i, dummy.matrix);
                    }
                    inst.instanceMatrix.needsUpdate = true;
                    mainGroup.add(inst);
                }
            }

            // 按主题显隐树底礼盒
            if (theme.giftsVisible) {
                const gPal = getThemeGiftPalette(theme);
                const rand = createSeededRandom(9001 + idx * 97);
                const giftCount = 7;
                for (let i = 0; i < giftCount; i++) {
                    const st = gPal[i % gPal.length];
                    const w = 1.25 + rand() * 0.85;
                    const h = 1.05 + rand() * 0.85;
                    const d = 1.15 + rand() * 0.8;
                    const box = makeGiftBox(this.shared, w, h, d, st.box, st.rib);
                    extraMaterials.push(box.userData.boxMat, box.userData.ribMat);
                    const angle = (i / giftCount) * Math.PI * 2 + 0.3;
                    const dist = 3.9 + (i % 2) * 1.9 + rand() * 0.7;
                    box.position.set(
                        Math.cos(angle) * dist,
                        -TREE_DIM.height * 0.5 - 0.8 + h * 0.5,
                        Math.sin(angle) * dist
                    );
                    box.rotation.y = angle + rand() * 0.6;
                    mainGroup.add(box);
                }
            }

            // 轻柔 GPU 飘雪（共享 gridSnowGeo）
            const snowMat = new THREE.ShaderMaterial({
                vertexShader: GPU_SNOW_VERT,
                fragmentShader: SNOW_FRAG,
                uniforms: {
                    uTime: { value: idx * 3.1 },
                    uPixelRatio: { value: this.activePixelRatio },
                    uPointScale: { value: 0.72 },
                    uAreaY: { value: 34.0 },
                    uColor: { value: new THREE.Color(theme.snowTint || '#ffffff') },
                    uOpacity: { value: 0.82 },
                },
                transparent: true,
                depthWrite: false,
                blending: THREE.AdditiveBlending,
            });
            extraMaterials.push(snowMat);
            const snowPoints = new THREE.Points(this.shared.gridSnowGeo, snowMat);
            snowPoints.frustumCulled = false;
            scene.add(snowPoints);

            this.gridItems.set(theme.id, {
                theme,
                scene,
                camera,
                mainGroup,
                floorMat,
                pineMat,
                ribbonPrimaryMat,
                ribbonSecondaryMat,
                ribbonDustMat,
                snowMat,
                topperRig,
                topperFlare,
                phaseOffset: idx * 0.85,
                extraMaterials,
            });
        });
    }

    /* ------------------------------------------------------------------------
     * 初始化全屏高配互动舞台场景
     * ---------------------------------------------------------------------- */

    _initStageScene() {
        const scene = new THREE.Scene();
        scene.fog = new THREE.FogExp2(0x060414, 0.0075);

        const camera = new THREE.PerspectiveCamera(STAGE_CAMERA_DEFAULT.fov, 1, 0.1, 600);
        camera.position.set(0, STAGE_CAMERA_DEFAULT.y, STAGE_CAMERA_DEFAULT.z);

        // OrbitControls（仅 stage 模式启用）
        const controls = new OrbitControls(camera, this.canvas);
        controls.enableDamping = true;
        controls.dampingFactor = 0.055;
        controls.enablePan = false;
        controls.minDistance = STAGE_CAMERA_DEFAULT.minDistance;
        controls.maxDistance = STAGE_CAMERA_DEFAULT.maxDistance;
        controls.minPolarAngle = Math.PI * 0.16;
        controls.maxPolarAngle = Math.PI * 0.56;
        controls.target.set(0, STAGE_CAMERA_DEFAULT.targetY, 0);
        controls.addEventListener('start', () => {
            this.stageState.userControllingCamera = true;
        });
        controls.addEventListener('end', () => {
            this.stageState.userControllingCamera = false;
        });
        controls.update();
        this.stageControls = controls;

        // 径向主题星夜穹顶
        const skyMat = new THREE.ShaderMaterial({
            vertexShader: SKY_VERT,
            fragmentShader: SKY_FRAG,
            uniforms: {
                uCenterColor: { value: new THREE.Color('#130b2e') },
                uEdgeColor: { value: new THREE.Color('#03020a') },
            },
            depthWrite: false,
            depthTest: false,
        });
        const skyMesh = new THREE.Mesh(this.shared.skyQuadGeo, skyMat);
        skyMesh.frustumCulled = false;
        skyMesh.renderOrder = -1000;
        scene.add(skyMesh);

        // 舞台灯光组
        scene.add(new THREE.AmbientLight(0xffffff, 0.62));
        const keyLight = new THREE.SpotLight(0xffe0a3, 980);
        keyLight.position.set(28, 38, 36);
        keyLight.angle = 0.55;
        keyLight.penumbra = 0.62;
        scene.add(keyLight);

        const rimLight = new THREE.SpotLight(0x66b8ff, 680);
        rimLight.position.set(-28, 20, -28);
        rimLight.angle = 0.6;
        rimLight.penumbra = 0.62;
        scene.add(rimLight);

        const fillLight = new THREE.DirectionalLight(0xfff1d6, 0.8);
        fillLight.position.set(0, 8, 42);
        scene.add(fillLight);

        const mainGroup = new THREE.Group();
        mainGroup.position.y = 0.9;
        scene.add(mainGroup);

        const innerLight = new THREE.PointLight(0xffd088, 3.0, 34);
        innerLight.position.set(0, 2, 0);
        mainGroup.add(innerLight);

        // 地面星环光晕与水波涟漪 Shader 圆盘
        const floorMat = new THREE.ShaderMaterial({
            vertexShader: FLOOR_VERT,
            fragmentShader: FLOOR_FRAG,
            uniforms: {
                uTime: { value: 0 },
                uRipple: { value: 0 },
                uExpansion: { value: 0 },
                uFloorColor: { value: new THREE.Color('#2d1c6e') },
                uRingColor: { value: new THREE.Color('#00f0ff') },
            },
            transparent: true,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
        });
        const floorMesh = new THREE.Mesh(this.shared.floorGeo, floorMat);
        floorMesh.position.y = -TREE_DIM.height * 0.5 - 0.1;
        scene.add(floorMesh);

        // 1. 高配多层垂枝松针点云（iPad/移动端 14,000，桌面 20,000）
        const stageParticleCount = this.isMobileOrTablet ? 14000 : 20000;
        const pineGeo = buildPineGeometry(stageParticleCount, 20261224);
        const pineMat = new THREE.ShaderMaterial({
            vertexShader: PINE_VERT,
            fragmentShader: PINE_FRAG,
            uniforms: {
                uTime: { value: 0 },
                uPixelRatio: { value: this.activePixelRatio },
                uPointScale: { value: 1.0 },
                uExpansion: { value: 0 },
                uPulse: { value: 0 },
                uDensityGain: { value: this.isMobileOrTablet ? 1.18 : 1.0 },
                uColorCore: { value: new THREE.Color('#2c1059') },
                uColorMid: { value: new THREE.Color('#00d8ff') },
                uColorTip: { value: new THREE.Color('#ff5ce6') },
                uColorSparkle: { value: new THREE.Color('#ffffff') },
            },
            transparent: true,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
        });
        const pinePoints = new THREE.Points(pineGeo, pineMat);
        pinePoints.frustumCulled = false;
        mainGroup.add(pinePoints);

        // 2. 可形变主副双螺旋丝带 + 伴生星尘
        const ribbonGeo1 = buildRibbonGeometry({
            phaseOffset: 0,
            width: 0.52,
            turns: TREE_DIM.ribbonTurns,
            orbitRadius: 15.2,
            tiltX: 0.34,
            tiltZ: 0.22,
            segs: 300,
        });
        const ribbonPrimaryMat = new THREE.ShaderMaterial({
            vertexShader: RIBBON_VERT,
            fragmentShader: RIBBON_FRAG,
            uniforms: {
                uColor: { value: new THREE.Color('#00f2fe') },
                uTime: { value: 0 },
                uExpansion: { value: 0 },
                uOpacity: { value: 0.92 },
                uPulse: { value: 0 },
            },
            transparent: true,
            depthWrite: false,
            side: THREE.DoubleSide,
            blending: THREE.AdditiveBlending,
        });
        const ribbonPrimaryMesh = new THREE.Mesh(ribbonGeo1, ribbonPrimaryMat);
        ribbonPrimaryMesh.frustumCulled = false;
        mainGroup.add(ribbonPrimaryMesh);

        const ribbonGeo2 = buildRibbonGeometry({
            phaseOffset: Math.PI,
            width: 0.36,
            turns: TREE_DIM.ribbonTurns - 0.5,
            orbitRadius: 17.8,
            tiltX: -0.38,
            tiltZ: -0.25,
            segs: 260,
        });
        const ribbonSecondaryMat = new THREE.ShaderMaterial({
            vertexShader: RIBBON_VERT,
            fragmentShader: RIBBON_FRAG,
            uniforms: {
                uColor: { value: new THREE.Color('#ff2bd6') },
                uTime: { value: 0 },
                uExpansion: { value: 0 },
                uOpacity: { value: 0.86 },
                uPulse: { value: 0 },
            },
            transparent: true,
            depthWrite: false,
            side: THREE.DoubleSide,
            blending: THREE.AdditiveBlending,
        });
        const ribbonSecondaryMesh = new THREE.Mesh(ribbonGeo2, ribbonSecondaryMat);
        ribbonSecondaryMesh.frustumCulled = false;
        mainGroup.add(ribbonSecondaryMesh);

        const ribbonDustGeo = buildRibbonDustGeometry(this.isMobileOrTablet ? 650 : 900, 882211);
        const ribbonDustMat = new THREE.ShaderMaterial({
            vertexShader: RIBBON_DUST_VERT,
            fragmentShader: RIBBON_DUST_FRAG,
            uniforms: {
                uColor: { value: new THREE.Color('#00f2fe') },
                uExpansion: { value: 0 },
                uTime: { value: 0 },
                uPixelRatio: { value: this.activePixelRatio },
                uPointScale: { value: 1.0 },
            },
            transparent: true,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
        });
        const ribbonDustPoints = new THREE.Points(ribbonDustGeo, ribbonDustMat);
        ribbonDustPoints.frustumCulled = false;
        mainGroup.add(ribbonDustPoints);

        // 3. 4 种可切换 3D 发光树顶 + 中心光晕
        const topperGroup = new THREE.Group();
        topperGroup.position.set(0, TREE_DIM.height * 0.5 + 1.35, 0);
        mainGroup.add(topperGroup);

        const defaultTheme = this.themes[0] || {
            ribbonPrimary: '#ffe184',
            ribbonSecondary: '#ff5ce6',
            treeColors: { sparkle: '#ffffff' },
        };
        const toppers = {
            star: buildTopperRig(this.shared, 'star', defaultTheme),
            diamond: buildTopperRig(this.shared, 'diamond', defaultTheme),
            snowflake: buildTopperRig(this.shared, 'snowflake', defaultTheme),
            heart: buildTopperRig(this.shared, 'heart', defaultTheme),
        };
        Object.values(toppers).forEach((t) => {
            t.visible = false;
            topperGroup.add(t);
        });
        if (toppers.heart.userData?.heartMat) {
            toppers.heart.userData.heartMat.uniforms.uPixelRatio.value = this.activePixelRatio;
        }

        const topperFlareMat = new THREE.SpriteMaterial({
            map: this.shared.flareTex,
            color: 0xffffff,
            transparent: true,
            opacity: 0.52,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
        });
        const topperFlare = new THREE.Sprite(topperFlareMat);
        topperFlare.scale.set(4.8, 4.8, 1);
        topperGroup.add(topperFlare);

        // 4. InstancedMesh 装饰球（支持树形 <-> 星环位置平滑过渡）
        const ornamentGroup = new THREE.Group();
        mainGroup.add(ornamentGroup);

        const ornamentMaterials = {
            gold: new THREE.MeshStandardMaterial({
                color: 0xf7d278,
                metalness: 0.92,
                roughness: 0.14,
                emissive: 0x5c3e08,
                emissiveIntensity: 0.36,
            }),
            accent: new THREE.MeshPhysicalMaterial({
                color: 0xc22026,
                metalness: 0.28,
                roughness: 0.16,
                clearcoat: 1.0,
                emissive: 0x3b0508,
                emissiveIntensity: 0.34,
            }),
            pearl: new THREE.MeshStandardMaterial({
                color: 0xfff8eb,
                metalness: 0.35,
                roughness: 0.2,
                emissive: 0x4f4638,
                emissiveIntensity: 0.28,
            }),
            bow: new THREE.MeshStandardMaterial({
                color: 0xfff0d4,
                metalness: 0.2,
                roughness: 0.34,
                emissive: 0x4a3b22,
                emissiveIntensity: 0.25,
            }),
        };

        const totalOrnaments = this.isMobileOrTablet ? 140 : 190;
        const ornamentSpecs = [
            { count: Math.round(totalOrnaments * 0.42), geo: this.shared.ornamentSphereGeo, mat: ornamentMaterials.gold },
            { count: Math.round(totalOrnaments * 0.25), geo: this.shared.ornamentSphereGeo, mat: ornamentMaterials.accent },
            { count: Math.round(totalOrnaments * 0.21), geo: this.shared.ornamentPearlGeo, mat: ornamentMaterials.pearl },
            { count: Math.max(14, Math.round(totalOrnaments * 0.12)), geo: this.shared.bowGeo, mat: ornamentMaterials.bow },
        ];
        const ornamentMeshes = [];
        const ornamentEntries = [];
        const ornRand = createSeededRandom(314159);

        for (const spec of ornamentSpecs) {
            const inst = new THREE.InstancedMesh(spec.geo, spec.mat, spec.count);
            inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
            inst.frustumCulled = false;
            ornamentGroup.add(inst);
            ornamentMeshes.push(inst);

            for (let i = 0; i < spec.count; i++) {
                const hNorm = 0.08 + Math.pow(ornRand(), 0.9) * 0.84;
                const y = hNorm * TREE_DIM.height - TREE_DIM.height * 0.5;
                const rad =
                    Math.max(0.6, TREE_DIM.radius * Math.pow(1.0 - hNorm, 0.94)) * (0.78 + ornRand() * 0.26);
                const angle = ornRand() * Math.PI * 2;
                const treePos = new THREE.Vector3(Math.cos(angle) * rad, y, Math.sin(angle) * rad);

                const gR = 12.5 + ornRand() * 14.0;
                const gA = angle + (ornRand() - 0.5) * 1.4;
                const gY = (ornRand() - 0.5) * 15.0;
                const galaxyPos = new THREE.Vector3(Math.cos(gA) * gR, gY, Math.sin(gA) * gR);

                const holder = new THREE.Object3D();
                holder.position.copy(treePos);
                holder.rotation.set(ornRand() * 3, ornRand() * 6, ornRand() * 3);
                const baseScale = 0.65 + ornRand() * 0.65;
                holder.scale.setScalar(baseScale);
                holder.updateMatrix();
                inst.setMatrixAt(i, holder.matrix);

                ornamentEntries.push({
                    instanced: inst,
                    index: i,
                    treePos,
                    galaxyPos,
                    baseScale,
                    rotSpeed: new THREE.Vector3(
                        (ornRand() - 0.5) * 1.1,
                        (ornRand() - 0.5) * 1.1,
                        (ornRand() - 0.5) * 1.1
                    ),
                    holder,
                });
            }
            inst.instanceMatrix.needsUpdate = true;
        }

        // 5. 树底精致礼盒群（10 个，支持树底 <-> 星环漂浮插值与主题换色）
        const giftGroup = new THREE.Group();
        mainGroup.add(giftGroup);
        const giftEntries = [];
        const giftRand = createSeededRandom(271828);
        const defaultGiftPal = getThemeGiftPalette(defaultTheme);
        const giftCount = 10;

        for (let i = 0; i < giftCount; i++) {
            const st = defaultGiftPal[i % defaultGiftPal.length];
            const w = 1.2 + giftRand() * 0.9;
            const h = 1.0 + giftRand() * 0.95;
            const d = 1.1 + giftRand() * 0.85;
            const box = makeGiftBox(this.shared, w, h, d, st.box, st.rib);

            const angle = (i / giftCount) * Math.PI * 2 + 0.25;
            const dist = 3.8 + (i % 2) * 2.1 + giftRand() * 0.8;
            const treePos = new THREE.Vector3(
                Math.cos(angle) * dist,
                -TREE_DIM.height * 0.5 - 0.85 + h * 0.5,
                Math.sin(angle) * dist
            );
            const gDist = 14.5 + giftRand() * 9.5;
            const galaxyPos = new THREE.Vector3(
                Math.cos(angle + 0.5) * gDist,
                -6.5 + giftRand() * 11.0,
                Math.sin(angle + 0.5) * gDist
            );

            box.position.copy(treePos);
            box.rotation.y = angle + giftRand() * 0.6;
            giftGroup.add(box);

            giftEntries.push({
                mesh: box,
                treePos,
                galaxyPos,
                baseRotY: box.rotation.y,
                spinSpeed: (giftRand() - 0.5) * 0.9,
            });
        }

        // 6. 星环 3D 漂浮汉字精灵容器
        const orbitWordGroup = new THREE.Group();
        mainGroup.add(orbitWordGroup);

        // 7. 8 张程序化纪念拍立得卡片
        const photoGroup = new THREE.Group();
        mainGroup.add(photoGroup);

        const polaroidEdgeMat = new THREE.MeshStandardMaterial({
            color: 0xd4b472,
            roughness: 0.36,
            metalness: 0.58,
            emissive: 0x3b2a10,
            emissiveIntensity: 0.22,
        });

        this.memoryCards = [];
        const maxAniso = this.renderer.capabilities.getMaxAnisotropy?.() || 4;
        const usableH = TREE_DIM.height * 0.78;
        const stepY = usableH / MEMORY_CARD_SPECS.length;

        MEMORY_CARD_SPECS.forEach((spec, i) => {
            const cardTex = createPolaroidCardTexture(spec, maxAniso);
            const frontMat = new THREE.MeshBasicMaterial({ map: cardTex, toneMapped: false });
            frontMat.color.setRGB(0.88, 0.88, 0.88);

            const body = new THREE.Mesh(this.shared.polaroidBoxGeo, [
                polaroidEdgeMat,
                polaroidEdgeMat,
                polaroidEdgeMat,
                polaroidEdgeMat,
                frontMat,
                frontMat,
            ]);

            const group = new THREE.Group();
            group.add(body);
            group.scale.setScalar(0.0001);
            photoGroup.add(group);

            const y = -usableH * 0.5 + stepY * i + stepY * 0.5;
            const normH = (y + TREE_DIM.height * 0.5) / TREE_DIM.height;
            const r = Math.max(TREE_DIM.radius * (1 - normH), 1.45) + 1.6;
            const angle = normH * Math.PI * 2 * 2.8 + i * GOLDEN_ANGLE;
            const posTree = new THREE.Vector3(Math.cos(angle) * r, y, Math.sin(angle) * r);

            const orbitAngle = (i / MEMORY_CARD_SPECS.length) * Math.PI * 2;
            const orbitRadius = 14.6 + (i % 3) * 2.5;
            const orbitY = Math.sin(orbitAngle * 2 + i) * 4.6;
            const posGalaxy = new THREE.Vector3(
                Math.cos(orbitAngle) * orbitRadius,
                orbitY,
                Math.sin(orbitAngle) * orbitRadius
            );

            this.memoryCards.push({
                index: i,
                title: spec.title,
                wish: spec.wish,
                group,
                tex: cardTex,
                frontMat,
                posTree,
                posGalaxy,
                orbitAngle,
                orbitRadius,
                orbitY,
                baseScale: 0.86,
            });
        });

        // 8. 远景闪烁星海
        const starCount = this.isMobileOrTablet ? 480 : 750;
        const starPositions = new Float32Array(starCount * 3);
        const starSizes = new Float32Array(starCount);
        const starPhases = new Float32Array(starCount);
        const starRand = createSeededRandom(667788);

        for (let i = 0; i < starCount; i++) {
            const r = 56 + starRand() * 88;
            const theta = starRand() * Math.PI * 2;
            const phi = Math.acos(2 * starRand() - 1);
            starPositions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
            starPositions[i * 3 + 1] = r * Math.cos(phi) * 0.72 + 4;
            starPositions[i * 3 + 2] = -Math.abs(r * Math.sin(phi) * Math.sin(theta)) - 14;
            starSizes[i] = 0.55 + starRand() * 1.6;
            starPhases[i] = starRand() * Math.PI * 2;
        }
        const starGeo = new THREE.BufferGeometry();
        starGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
        starGeo.setAttribute('aSize', new THREE.BufferAttribute(starSizes, 1));
        starGeo.setAttribute('aPhase', new THREE.BufferAttribute(starPhases, 1));

        const starMat = new THREE.ShaderMaterial({
            vertexShader: STAR_VERT,
            fragmentShader: STAR_FRAG,
            uniforms: {
                uTime: { value: 0 },
                uPixelRatio: { value: this.activePixelRatio },
                uColor: { value: new THREE.Color('#fff5dc') },
            },
            transparent: true,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
        });
        const starPoints = new THREE.Points(starGeo, starMat);
        starPoints.frustumCulled = false;
        scene.add(starPoints);

        // 9. 景深飘雪（支持暴雪庆祝脉冲丝滑加速）
        const snowArea = { x: 88, y: 58, z: 62 };
        const snowCount = this.isMobileOrTablet ? 600 : 950;
        const snowPositions = new Float32Array(snowCount * 3);
        const snowSizes = new Float32Array(snowCount);
        const snowPhases = new Float32Array(snowCount);
        const snowSpeeds = new Float32Array(snowCount);
        const snowSway = new Float32Array(snowCount);
        const snowRand = createSeededRandom(998877);

        for (let i = 0; i < snowCount; i++) {
            snowPositions[i * 3] = (snowRand() - 0.5) * snowArea.x;
            snowPositions[i * 3 + 1] = (snowRand() - 0.5) * snowArea.y;
            snowPositions[i * 3 + 2] = (snowRand() - 0.5) * snowArea.z;
            snowSizes[i] = 0.48 + snowRand() * 1.55;
            snowPhases[i] = snowRand() * Math.PI * 2;
            snowSpeeds[i] = 2.2 + snowRand() * 4.6;
            snowSway[i] = 0.35 + snowRand() * 1.1;
        }
        const snowGeo = new THREE.BufferGeometry();
        snowGeo.setAttribute('position', new THREE.BufferAttribute(snowPositions, 3));
        snowGeo.setAttribute('aSize', new THREE.BufferAttribute(snowSizes, 1));
        snowGeo.setAttribute('aPhase', new THREE.BufferAttribute(snowPhases, 1));

        const snowMat = new THREE.ShaderMaterial({
            vertexShader: STAGE_SNOW_VERT,
            fragmentShader: SNOW_FRAG,
            uniforms: {
                uTime: { value: 0 },
                uPixelRatio: { value: this.activePixelRatio },
                uColor: { value: new THREE.Color('#ffffff') },
                uOpacity: { value: 0.95 },
            },
            transparent: true,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
        });
        const snowPoints = new THREE.Points(snowGeo, snowMat);
        snowPoints.frustumCulled = false;
        scene.add(snowPoints);

        this.stage = {
            scene,
            camera,
            mainGroup,
            skyMat,
            floorMat,
            keyLight,
            rimLight,
            innerLight,
            pineGeo,
            pineMat,
            ribbonGeo1,
            ribbonPrimaryMat,
            ribbonGeo2,
            ribbonSecondaryMat,
            ribbonSecondaryMesh,
            ribbonDustGeo,
            ribbonDustMat,
            topperGroup,
            toppers,
            topperFlare,
            topperFlareMat,
            ornamentGroup,
            ornamentMaterials,
            ornamentMeshes,
            ornamentEntries,
            giftGroup,
            giftEntries,
            orbitWordGroup,
            orbitWords: [],
            orbitWordsKey: '',
            photoGroup,
            polaroidEdgeMat,
            starGeo,
            starMat,
            snowGeo,
            snowMat,
            snowSpeeds,
            snowSway,
            snowArea,
        };
    }

    _rebuildStageOrbitWords(theme) {
        const st = this.stage;
        if (!st) return;
        const words = Array.isArray(theme.orbitWords) && theme.orbitWords.length
            ? theme.orbitWords
            : ['星愿', '欢愉', '爱意', '回忆'];
        const glowHex = theme.ribbonPrimary || '#ffe184';
        const key = `${words.join('|')}::${glowHex}`;
        if (st.orbitWordsKey === key) return;
        st.orbitWordsKey = key;

        while (st.orbitWordGroup.children.length) {
            const ch = st.orbitWordGroup.children[0];
            if (ch.material?.map) ch.material.map.dispose();
            if (ch.material) ch.material.dispose();
            st.orbitWordGroup.remove(ch);
        }
        st.orbitWords.length = 0;

        const slots = [
            { radius: 15.8, yOffset: 4.8, angleOffset: 0.4 },
            { radius: 16.6, yOffset: 3.0, angleOffset: 2.0 },
            { radius: 14.9, yOffset: -2.2, angleOffset: 3.65 },
            { radius: 18.0, yOffset: -3.6, angleOffset: 5.15 },
        ];

        words.slice(0, 4).forEach((text, i) => {
            const slot = slots[i % slots.length];
            const sprite = makeWordSprite(text, glowHex);
            st.orbitWordGroup.add(sprite);
            st.orbitWords.push({
                text,
                radius: slot.radius,
                yOffset: slot.yOffset,
                angleOffset: slot.angleOffset,
                sprite,
            });
        });
    }

    /* ------------------------------------------------------------------------
     * 事件监听、Resize 与 ContextLost 保护
     * ---------------------------------------------------------------------- */

    _bindEvents() {
        this._onResize = () => {
            this._syncRendererSize(false);
        };
        this._onOrientationChange = () => {
            // iPad Safari 横竖屏切换后视口尺寸有 1~2 帧延迟，顺延再校一次
            this._syncRendererSize(false);
            setTimeout(() => {
                if (!this.disposed) this._syncRendererSize(false);
            }, 180);
        };
        this._onContextLost = (e) => {
            e.preventDefault();
            this.contextLost = true;
        };
        this._onContextRestored = () => {
            this.contextLost = false;
            this._syncRendererSize(true);
        };

        window.addEventListener('resize', this._onResize, { passive: true });
        window.addEventListener('orientationchange', this._onOrientationChange, { passive: true });
        this.canvas.addEventListener('webglcontextlost', this._onContextLost, false);
        this.canvas.addEventListener('webglcontextrestored', this._onContextRestored, false);
    }

    _syncRendererSize(force = false) {
        const w = Math.max(1, Math.round(this.canvas.clientWidth || window.innerWidth || 1));
        const h = Math.max(1, Math.round(this.canvas.clientHeight || window.innerHeight || 1));

        this._updatePixelRatio();

        if (force || w !== this.canvasWidth || h !== this.canvasHeight) {
            this.canvasWidth = w;
            this.canvasHeight = h;
            this.renderer.setSize(w, h, false);
            if (this.stage) {
                this.stage.camera.aspect = w / h;
                this.stage.camera.updateProjectionMatrix();
            }
        }
    }

    _resetStageCamera() {
        if (!this.stage || !this.stageControls) return;
        const w = Math.max(1, this.canvasWidth || window.innerWidth || 1);
        const h = Math.max(1, this.canvasHeight || window.innerHeight || 1);
        const aspect = w / h;
        const cam = this.stage.camera;
        cam.aspect = aspect;
        cam.updateProjectionMatrix();

        const initialZ = aspect < 0.72 ? STAGE_CAMERA_DEFAULT.z * 1.26 : STAGE_CAMERA_DEFAULT.z;
        cam.position.set(0, STAGE_CAMERA_DEFAULT.y, initialZ);
        this.stageControls.target.set(0, STAGE_CAMERA_DEFAULT.targetY, 0);
        this.stageControls.update();
    }

    /* ------------------------------------------------------------------------
     * 公开 API（精确匹配要求签名）
     * ---------------------------------------------------------------------- */

    bindGridSlots(slots) {
        if (!Array.isArray(slots)) {
            this.gridSlots = [];
            return;
        }
        this.gridSlots = slots.filter((s) => s && s.id && s.el);
    }

    setLandscapeRotated(rotated) {
        const next = Boolean(rotated);
        if (this.landscapeRotated !== next) {
            this.landscapeRotated = next;
        }
        this._syncRendererSize(true);
        if (this.viewMode === 'stage') {
            this._resetStageCamera();
        }
    }

    notifyLayoutChange() {
        this._syncRendererSize(true);
        if (this.viewMode === 'stage') {
            this._resetStageCamera();
        }
    }

    setViewMode(mode, themeId = null) {
        const nextMode = mode === 'stage' ? 'stage' : 'grid';
        if (themeId && this.themeMap[themeId]) {
            this.setStageTheme(themeId);
        }

        const changed = this.viewMode !== nextMode;
        this.viewMode = nextMode;
        this._updatePixelRatio();

        if (nextMode === 'stage') {
            this._syncRendererSize(false);
            this._resetStageCamera();
            this.stageControls.enabled = true;
            this.stageState.userControllingCamera = false;
            if (changed) {
                this.stageState.rotationX = 0;
            }
        } else {
            this.stageControls.enabled = false;
            this.stageState.userControllingCamera = false;
        }
    }

    setStageTheme(themeId) {
        const theme = this.themeMap[themeId] || this.themes[0];
        if (!theme || !this.stage) return;
        this.stageThemeId = theme.id;

        const st = this.stage;
        st.scene.fog.color.set(theme.fog || theme.bgEdge || '#05060c');
        st.scene.fog.density = theme.fogDensity || 0.0075;

        st.skyMat.uniforms.uCenterColor.value.set(theme.bgCenter || '#141428');
        st.skyMat.uniforms.uEdgeColor.value.set(theme.bgEdge || '#04040a');

        st.floorMat.uniforms.uFloorColor.value.set(theme.floorColor || '#1e3a5f');
        st.floorMat.uniforms.uRingColor.value.set(theme.floorRingColor || '#ffe184');

        st.innerLight.color.set(theme.treeColors.sparkle || '#ffffff');
        st.keyLight.color.set(theme.ribbonPrimary || '#ffe184');
        st.rimLight.color.set(theme.treeColors.mid || '#66b8ff');

        st.pineMat.uniforms.uColorCore.value.set(theme.treeColors.core);
        st.pineMat.uniforms.uColorMid.value.set(theme.treeColors.mid);
        st.pineMat.uniforms.uColorTip.value.set(theme.treeColors.tip);
        st.pineMat.uniforms.uColorSparkle.value.set(theme.treeColors.sparkle);

        st.ribbonPrimaryMat.uniforms.uColor.value.set(theme.ribbonPrimary);
        st.ribbonSecondaryMat.uniforms.uColor.value.set(theme.ribbonSecondary);
        st.ribbonSecondaryMesh.visible = Boolean(theme.ribbonSecondaryVisible);
        st.ribbonDustMat.uniforms.uColor.value.set(theme.ribbonPrimary);

        // 4 种 3D 发光树顶即时切换与主题着色
        const topperKind = theme.topper || 'star';
        st.toppers.star.visible = topperKind === 'star';
        st.toppers.diamond.visible = topperKind === 'diamond';
        st.toppers.snowflake.visible = topperKind === 'snowflake';
        st.toppers.heart.visible = topperKind === 'heart';

        if (topperKind === 'star') {
            const ud = st.toppers.star.userData;
            ud.mat.color.set(theme.treeColors.sparkle).lerp(new THREE.Color(theme.ribbonPrimary), 0.55);
            ud.mat.emissive.set(theme.ribbonPrimary);
        } else if (topperKind === 'diamond') {
            const ud = st.toppers.diamond.userData;
            ud.coreMat.emissive.set(theme.ribbonPrimary);
            ud.wireMat.color.set(theme.ribbonSecondary);
            ud.ringMat1.color.set(theme.ribbonPrimary);
            ud.ringMat2.color.set(theme.ribbonSecondary);
        } else if (topperKind === 'snowflake') {
            const ud = st.toppers.snowflake.userData;
            ud.mat.emissive.set(theme.ribbonPrimary);
        } else if (topperKind === 'heart') {
            const ud = st.toppers.heart.userData;
            ud.heartMat.uniforms.uColorA.value.set(theme.ribbonPrimary);
            ud.heartMat.uniforms.uColorB.value.set(theme.treeColors.sparkle);
        }
        st.topperFlareMat.color.set(theme.treeColors.sparkle || theme.ribbonPrimary);

        // 装饰球与礼盒可见性与主题配色同步
        st.ornamentGroup.visible = Boolean(theme.ornamentsVisible);
        if (theme.ornamentsVisible) {
            const pal = getThemeOrnamentPalette(theme);
            st.ornamentMaterials.gold.color.setHex(pal.gold);
            st.ornamentMaterials.gold.emissive.setHex(pal.goldEmissive);
            st.ornamentMaterials.accent.color.setHex(pal.accent);
            st.ornamentMaterials.accent.emissive.setHex(pal.accentEmissive);
            st.ornamentMaterials.pearl.color.setHex(pal.pearl);
            st.ornamentMaterials.pearl.emissive.setHex(pal.pearlEmissive);
            st.ornamentMaterials.bow.color.setHex(pal.bow);
        }

        st.giftGroup.visible = Boolean(theme.giftsVisible);
        if (theme.giftsVisible) {
            const gPal = getThemeGiftPalette(theme);
            st.giftEntries.forEach((entry, i) => {
                const c = gPal[i % gPal.length];
                entry.mesh.userData.boxMat.color.setHex(c.box);
                entry.mesh.userData.boxMat.emissive.setHex(c.box);
                entry.mesh.userData.ribMat.color.setHex(c.rib);
                entry.mesh.userData.ribMat.emissive.setHex(c.rib);
            });
        }

        // 拍立得边框色呼应主题高光
        st.polaroidEdgeMat.color.set(theme.ribbonPrimary).lerp(new THREE.Color('#d8be82'), 0.55);

        // 雪花与星海色调
        st.snowMat.uniforms.uColor.value.set(theme.snowTint || '#ffffff');
        st.starMat.uniforms.uColor.value.set(theme.snowTint || '#fff5dc');

        // 3D 漂浮星环汉字
        this._rebuildStageOrbitWords(theme);
    }

    setInteractionMode(mode, opts = {}) {
        const valid = ['TREE', 'GALAXY', 'MEMORY', 'GREETINGS'];
        const next = valid.includes(mode) ? mode : 'TREE';
        const prev = this.stageState.interactionMode;
        this.stageState.interactionMode = next;

        if (next === 'GALAXY' || next === 'MEMORY') {
            this.stageState.targetExpansion = 1;
        } else {
            this.stageState.targetExpansion = 0;
        }

        if (opts && typeof opts.turboSpin === 'boolean') {
            this.stageState.turboSpin = opts.turboSpin;
        } else if (next !== 'GALAXY' && next !== 'TREE') {
            this.stageState.turboSpin = false;
        }

        if (next === 'GREETINGS' && prev !== 'GREETINGS') {
            this.triggerCelebrationPulse();
        }
    }

    setHandControl(detected, nx = 0, ny = 0) {
        this.stageState.hand.detected = Boolean(detected);
        if (detected) {
            this.stageState.hand.nx = THREE.MathUtils.clamp(Number(nx) || 0, -1, 1);
            this.stageState.hand.ny = THREE.MathUtils.clamp(Number(ny) || 0, -1, 1);
        }
    }

    stepMemoryCard(delta = 1) {
        const total = this.memoryCards.length;
        if (!total) return { index: 0, total: 0, title: '' };
        const step = Number(delta) || 1;
        this.stageState.activeCardIndex =
            (((this.stageState.activeCardIndex + step) % total) + total) % total;
        const card = this.memoryCards[this.stageState.activeCardIndex];
        return {
            index: this.stageState.activeCardIndex,
            total,
            title: card.title,
        };
    }

    triggerCelebrationPulse() {
        this.stageState.snowBurstBoost = 3.2;
        this.stageState.rippleActive = true;
        this.stageState.rippleProgress = 0.002;
        this.stageState.celebrationPulse = 1.0;
    }

    getStageState() {
        const card = this.memoryCards[this.stageState.activeCardIndex] || null;
        return {
            viewMode: this.viewMode,
            themeId: this.stageThemeId,
            interactionMode: this.stageState.interactionMode,
            expansion: this.stageState.expansion,
            targetExpansion: this.stageState.targetExpansion,
            turboSpin: this.stageState.turboSpin,
            handDetected: this.stageState.hand.detected,
            activeCardIndex: this.stageState.activeCardIndex,
            activeCardTitle: card ? card.title : '',
            cardCount: this.memoryCards.length,
            isMobileOrTablet: this.isMobileOrTablet,
        };
    }

    /* ------------------------------------------------------------------------
     * 每帧主循环：分派 Grid 多视口 Scissor 或 Stage 全屏舞台渲染
     * ---------------------------------------------------------------------- */

    _animate() {
        if (this.disposed) return;
        this.rafId = requestAnimationFrame(this._animate);
        if (this.contextLost) return;

        const dt = Math.min(this.clock.getDelta(), 0.05);
        this.elapsed += dt;

        this._syncRendererSize(false);

        if (this.viewMode === 'grid') {
            this._renderGrid(dt);
        } else {
            this._updateStage(dt);
            this._renderStage();
        }
    }

    _renderGrid(dt) {
        const renderer = this.renderer;
        const canvasRect = this.canvas.getBoundingClientRect();
        const canvasW = this.canvasWidth;
        const canvasH = this.canvasHeight;

        // 全画布清透，仅在绑定槽位内绘制 3D 圣诞树
        renderer.setScissorTest(false);
        renderer.setViewport(0, 0, canvasW, canvasH);
        renderer.setClearColor(0x000000, 0);
        renderer.clear(true, true, true);

        if (!this.gridSlots.length || canvasW < 2 || canvasH < 2) return;

        renderer.setScissorTest(true);
        const t = this.elapsed;

        for (let i = 0; i < this.gridSlots.length; i++) {
            const slot = this.gridSlots[i];
            const item = this.gridItems.get(slot.id);
            if (!item || !slot.el) continue;

            const rect = slot.el.getBoundingClientRect();
            if (
                rect.width < 4 ||
                rect.height < 4 ||
                rect.bottom <= canvasRect.top ||
                rect.top >= canvasRect.bottom ||
                rect.right <= canvasRect.left ||
                rect.left >= canvasRect.right
            ) {
                continue;
            }

            // CSS 像素坐标系 -> WebGL 左下角坐标系（兼容原生横屏与竖屏 90° 强制横屏壳）
            let vpX;
            let vpY;
            let vpW;
            let vpH;
            if (this.landscapeRotated) {
                const localLeft = rect.top - canvasRect.top;
                const localTop = canvasRect.right - rect.right;
                vpW = rect.height;
                vpH = rect.width;
                vpX = localLeft;
                vpY = canvasH - (localTop + vpH);
            } else {
                vpX = rect.left - canvasRect.left;
                vpY = canvasRect.bottom - rect.bottom;
                vpW = rect.width;
                vpH = rect.height;
            }

            // Scissor 严格裁剪在 canvas 可见范围内，避免滚动半出屏卡片越界或拉伸
            const scLeft = Math.max(0, Math.floor(vpX));
            const scBottom = Math.max(0, Math.floor(vpY));
            const scRight = Math.min(canvasW, Math.ceil(vpX + vpW));
            const scTop = Math.min(canvasH, Math.ceil(vpY + vpH));
            const scW = scRight - scLeft;
            const scH = scTop - scBottom;
            if (scW < 2 || scH < 2) continue;

            const aspect = vpW / vpH;
            if (Math.abs(item.camera.aspect - aspect) > 0.005) {
                item.camera.aspect = aspect;
                item.camera.updateProjectionMatrix();
            }
            // 横屏宽画幅专属黄金构图：树顶星芒与底部礼盒饱满完整居中
            const camZ = aspect < 0.9 ? 43.0 / Math.max(0.7, aspect) * 0.85 : 38.8;
            item.camera.position.set(0, 1.25, THREE.MathUtils.clamp(camZ, 37.5, 50));
            item.camera.lookAt(0, 0.25, 0);

            // 更新该主题的轻盈旋转与着色器时间
            const localT = t + item.phaseOffset;
            item.mainGroup.rotation.y = localT * 0.36;

            // 粒子尺寸按槽位高度自适应，确保小卡片中依然细腻不糊团
            const vpScale = THREE.MathUtils.clamp(vpH / 420, 0.44, 1.05);
            item.pineMat.uniforms.uTime.value = localT;
            item.pineMat.uniforms.uPointScale.value = vpScale;
            item.ribbonPrimaryMat.uniforms.uTime.value = localT;
            if (item.ribbonSecondaryMat) item.ribbonSecondaryMat.uniforms.uTime.value = localT;
            item.ribbonDustMat.uniforms.uTime.value = localT;
            item.ribbonDustMat.uniforms.uPointScale.value = vpScale;
            item.floorMat.uniforms.uTime.value = localT;
            item.snowMat.uniforms.uTime.value = localT;
            item.snowMat.uniforms.uPointScale.value = vpScale;

            this._animateTopperRig(item.topperRig, item.camera, localT, vpScale);
            const fScale = 4.4 + 0.7 * Math.sin(localT * 2.4);
            item.topperFlare.scale.set(fScale, fScale, 1);

            renderer.setViewport(vpX, vpY, vpW, vpH);
            renderer.setScissor(scLeft, scBottom, scW, scH);
            renderer.clearDepth();
            renderer.render(item.scene, item.camera);
        }

        renderer.setScissorTest(false);
    }

    _animateTopperRig(rig, camera, t, pointScale = 1.0) {
        const ud = rig.userData;
        if (!ud) return;
        if (ud.kind === 'star') {
            rig.lookAt(camera.position);
            ud.mat.emissiveIntensity = 1.25 + 0.42 * Math.sin(t * 2.1);
        } else if (ud.kind === 'diamond') {
            rig.rotation.y = t * 1.15;
            ud.ring1.rotation.z = t * 1.65;
            ud.ring2.rotation.z = -t * 1.35;
        } else if (ud.kind === 'snowflake') {
            rig.rotation.y = t * 0.72;
            rig.rotation.z = Math.sin(t * 0.9) * 0.15;
        } else if (ud.kind === 'heart') {
            rig.rotation.y = t * 0.85;
            const pulse = 1.0 + 0.075 * Math.sin(t * 3.1);
            rig.scale.setScalar(pulse);
            if (ud.heartMat) {
                ud.heartMat.uniforms.uPointScale.value = pointScale;
            }
        }
    }

    _updateStage(dt) {
        const st = this.stage;
        const s = this.stageState;
        const t = this.elapsed;

        // 1. 粒子树 <-> 星环平滑插值
        s.expansion += (s.targetExpansion - s.expansion) * damp(4.2, dt);
        const exp = s.expansion;
        const smoothExp = exp * exp * (3 - 2 * exp);

        // 2. 庆祝脉冲（暴雪 + 地面双涟漪水波 + 树身短暂高光）
        if (s.rippleActive) {
            s.rippleProgress += dt * 0.56;
            if (s.rippleProgress >= 1.0) {
                s.rippleProgress = 0;
                s.rippleActive = false;
            }
        }
        if (s.snowBurstBoost > 0) {
            s.snowBurstBoost = Math.max(0, s.snowBurstBoost - dt * 1.45);
        }
        if (s.celebrationPulse > 0) {
            s.celebrationPulse = Math.max(0, s.celebrationPulse - dt * 1.25);
        }

        // 3. 旋转控制：手掌控视角 / 涡轮极速旋转 / 自动优雅旋转（不抢 OrbitControls）
        if (s.interactionMode === 'GALAXY' && s.hand.detected && !s.turboSpin && !s.userControllingCamera) {
            const targetY = s.hand.nx * Math.PI * 1.15;
            const targetX = s.hand.ny * Math.PI * 0.24;
            s.rotationY += (targetY - s.rotationY) * damp(3.5, dt);
            s.rotationX += (targetX - s.rotationX) * damp(3.5, dt);
        } else {
            if (!s.userControllingCamera) {
                const spinSpeed = s.turboSpin
                    ? 2.25
                    : s.interactionMode === 'MEMORY'
                      ? 0.06
                      : exp > 0.4
                        ? 0.17
                        : 0.28;
                s.rotationY += spinSpeed * dt;
            }
            s.rotationX += (0 - s.rotationX) * damp(3.2, dt);
        }
        st.mainGroup.rotation.y = s.rotationY;
        st.mainGroup.rotation.x = s.rotationX;

        this.stageControls.update();

        // 4. 更新松针、丝带、地面、星海 Uniforms
        const turboBoost = s.turboSpin ? 0.35 : 0;
        const pulse = Math.min(1.0, s.celebrationPulse + turboBoost);
        const stagePointScale = THREE.MathUtils.clamp(this.canvasHeight / 860, 0.78, 1.12);

        st.pineMat.uniforms.uTime.value = t;
        st.pineMat.uniforms.uExpansion.value = exp;
        st.pineMat.uniforms.uPulse.value = pulse;
        st.pineMat.uniforms.uPointScale.value = stagePointScale;

        st.ribbonPrimaryMat.uniforms.uTime.value = t;
        st.ribbonPrimaryMat.uniforms.uExpansion.value = exp;
        st.ribbonPrimaryMat.uniforms.uPulse.value = pulse;

        st.ribbonSecondaryMat.uniforms.uTime.value = t;
        st.ribbonSecondaryMat.uniforms.uExpansion.value = exp;
        st.ribbonSecondaryMat.uniforms.uPulse.value = pulse;

        st.ribbonDustMat.uniforms.uTime.value = t;
        st.ribbonDustMat.uniforms.uExpansion.value = exp;
        st.ribbonDustMat.uniforms.uPointScale.value = stagePointScale;

        st.floorMat.uniforms.uTime.value = t;
        st.floorMat.uniforms.uExpansion.value = exp;
        st.floorMat.uniforms.uRipple.value = s.rippleProgress;

        st.starMat.uniforms.uTime.value = t;

        // 5. 树顶动态
        const activeTopper =
            st.toppers.star.visible
                ? st.toppers.star
                : st.toppers.diamond.visible
                  ? st.toppers.diamond
                  : st.toppers.snowflake.visible
                    ? st.toppers.snowflake
                    : st.toppers.heart;
        this._animateTopperRig(activeTopper, st.camera, t, stagePointScale);
        const fScale = 4.6 + 0.9 * Math.sin(t * 2.4) + pulse * 1.6;
        st.topperFlare.scale.set(fScale, fScale, 1);

        // 6. 装饰球与礼盒形变插值（树形 <-> 星环）
        if (st.ornamentGroup.visible) {
            for (let i = 0; i < st.ornamentEntries.length; i++) {
                const item = st.ornamentEntries[i];
                item.holder.position.lerpVectors(item.treePos, item.galaxyPos, smoothExp);
                if (smoothExp > 0.02) {
                    item.holder.rotation.x += item.rotSpeed.x * dt * smoothExp;
                    item.holder.rotation.y += item.rotSpeed.y * dt * smoothExp;
                    item.holder.rotation.z += item.rotSpeed.z * dt * smoothExp;
                }
                const sc = item.baseScale * (1 + smoothExp * 0.32);
                item.holder.scale.setScalar(sc);
                item.holder.updateMatrix();
                item.instanced.setMatrixAt(item.index, item.holder.matrix);
            }
            for (let i = 0; i < st.ornamentMeshes.length; i++) {
                st.ornamentMeshes[i].instanceMatrix.needsUpdate = true;
            }
        }

        if (st.giftGroup.visible) {
            for (let i = 0; i < st.giftEntries.length; i++) {
                const g = st.giftEntries[i];
                g.mesh.position.lerpVectors(g.treePos, g.galaxyPos, smoothExp);
                g.mesh.rotation.y = g.baseRotY + t * g.spinSpeed * smoothExp;
                g.mesh.rotation.x = Math.sin(t * 1.1 + i) * 0.25 * smoothExp;
                g.mesh.scale.setScalar(1 + smoothExp * 0.2);
            }
        }

        // 7. 4 个 3D 漂浮星环汉字（展开时优雅浮现并绕轨公转）
        const wordOpacity = THREE.MathUtils.smoothstep(exp, 0.2, 0.72);
        st.orbitWordGroup.visible = wordOpacity > 0.01;
        if (st.orbitWordGroup.visible) {
            for (let i = 0; i < st.orbitWords.length; i++) {
                const w = st.orbitWords[i];
                const a = w.angleOffset + t * 0.16;
                w.sprite.position.set(
                    Math.cos(a) * w.radius,
                    w.yOffset + Math.sin(t * 1.2 + i) * 0.7,
                    Math.sin(a) * w.radius
                );
                w.sprite.material.opacity = wordOpacity * 0.9;
            }
        }

        // 8. 8 张程序化纪念拍立得（支持 MEMORY 模式相机正前方严格居中放大聚焦）
        this._updateStageMemoryCards(dt, t, smoothExp);

        // 9. 景深飘雪更新（含暴雪庆祝脉冲加速）
        st.snowMat.uniforms.uTime.value = t;
        const posArr = st.snowGeo.attributes.position.array;
        const snowCount = st.snowSpeeds.length;
        const speedScale = 1 + s.snowBurstBoost + (s.turboSpin ? 0.65 : 0);
        const halfY = st.snowArea.y * 0.5;
        for (let i = 0; i < snowCount; i++) {
            const i3 = i * 3;
            posArr[i3 + 1] -= st.snowSpeeds[i] * speedScale * dt;
            posArr[i3] += Math.sin(t * 0.9 + i * 0.37) * st.snowSway[i] * dt;
            posArr[i3 + 2] += Math.cos(t * 0.7 + i * 0.23) * st.snowSway[i] * 0.4 * dt;

            if (posArr[i3 + 1] < -halfY) {
                posArr[i3] = THREE.MathUtils.randFloatSpread(st.snowArea.x);
                posArr[i3 + 1] = halfY;
                posArr[i3 + 2] = THREE.MathUtils.randFloatSpread(st.snowArea.z);
            }
        }
        st.snowGeo.attributes.position.needsUpdate = true;
    }

    _updateStageMemoryCards(dt, t, smoothExp) {
        const st = this.stage;
        const s = this.stageState;
        const isMemory = s.interactionMode === 'MEMORY';
        const vis = isMemory ? 1.0 : THREE.MathUtils.smoothstep(s.expansion, 0.08, 0.45);

        st.photoGroup.visible = vis > 0.01;
        if (!st.photoGroup.visible) return;

        const cam = st.camera;
        const activeIdx = s.activeCardIndex;

        if (isMemory) {
            st.mainGroup.updateMatrixWorld(true);
            cam.updateMatrixWorld();
            cam.getWorldDirection(this._camForward);
            this._camUp.set(0, 1, 0).applyQuaternion(cam.quaternion);

            const camDist = cam.position.distanceTo(this.stageControls.target);
            const isPortrait = cam.aspect < 0.78;
            const desiredDist = isPortrait ? 15.2 : 12.6;
            const safeDist = Math.max(7.2, Math.min(desiredDist, camDist * 0.55));

            this._focusWorld.copy(cam.position).addScaledVector(this._camForward, safeDist);
            this._focusWorld.addScaledVector(this._camUp, isPortrait ? 0.4 : 0.28);

            this._invMatrix.copy(st.mainGroup.matrixWorld).invert();
            st.mainGroup.getWorldQuaternion(this._parentQuat);
            this._targetLocalQuat.copy(this._parentQuat).invert().multiply(cam.quaternion);
        }

        for (let i = 0; i < this.memoryCards.length; i++) {
            const card = this.memoryCards[i];
            const isFocused = isMemory && i === activeIdx;

            if (isFocused) {
                this._tmpTarget.copy(this._focusWorld).applyMatrix4(this._invMatrix);
                card.group.position.lerp(this._tmpTarget, damp(14.0, dt));
                card.group.quaternion.slerp(this._targetLocalQuat, damp(16.0, dt));

                const focusScale = cam.aspect < 0.78 ? 2.15 : 2.52;
                card.group.scale.lerp(this._tmpScale.setScalar(focusScale), damp(12.0, dt));
                card.group.renderOrder = 20;
            } else {
                card.group.renderOrder = 0;
                const a = card.orbitAngle + t * 0.08 * smoothExp;
                const gx = Math.cos(a) * card.orbitRadius;
                const gz = Math.sin(a) * card.orbitRadius;
                const gy = card.orbitY + Math.sin(t * 1.1 + i) * 0.45 * smoothExp;

                this._tmpTarget.set(
                    THREE.MathUtils.lerp(card.posTree.x, gx, smoothExp),
                    THREE.MathUtils.lerp(card.posTree.y, gy, smoothExp),
                    THREE.MathUtils.lerp(card.posTree.z, gz, smoothExp)
                );
                card.group.position.lerp(this._tmpTarget, damp(5.2, dt));

                if (smoothExp < 0.25) {
                    this._tmpVec.set(0, card.group.position.y + st.mainGroup.position.y, 0);
                    card.group.lookAt(this._tmpVec);
                    card.group.rotateY(Math.PI);
                } else {
                    card.group.lookAt(cam.position);
                }

                const baseS = card.baseScale * vis * (1.0 + smoothExp * 0.7) * (isMemory ? 0.62 : 1.0);
                card.group.scale.lerp(this._tmpScale.setScalar(Math.max(0.0001, baseS)), damp(5.5, dt));
            }
        }
    }

    _renderStage() {
        const renderer = this.renderer;
        renderer.setScissorTest(false);
        renderer.setViewport(0, 0, this.canvasWidth, this.canvasHeight);
        renderer.setClearColor(0x000000, 1);
        renderer.clear(true, true, true);
        renderer.render(this.stage.scene, this.stage.camera);
    }

    /* ------------------------------------------------------------------------
     * 完整资源释放
     * ---------------------------------------------------------------------- */

    dispose() {
        if (this.disposed) return;
        this.disposed = true;

        if (this.rafId) {
            cancelAnimationFrame(this.rafId);
            this.rafId = 0;
        }

        window.removeEventListener('resize', this._onResize);
        window.removeEventListener('orientationchange', this._onOrientationChange);
        this.canvas.removeEventListener('webglcontextlost', this._onContextLost);
        this.canvas.removeEventListener('webglcontextrestored', this._onContextRestored);

        if (this.stageControls) {
            this.stageControls.dispose();
        }

        // 释放宫格材质
        if (this.gridItems) {
            for (const item of this.gridItems.values()) {
                for (const mat of item.extraMaterials) {
                    mat?.dispose?.();
                }
                const ud = item.topperRig?.userData;
                if (ud?.mat) ud.mat.dispose();
                if (ud?.coreMat) ud.coreMat.dispose();
                if (ud?.wireMat) ud.wireMat.dispose();
                if (ud?.ringMat1) ud.ringMat1.dispose();
                if (ud?.ringMat2) ud.ringMat2.dispose();
                if (ud?.heartMat) ud.heartMat.dispose();
            }
            this.gridItems.clear();
        }

        // 释放舞台独立资源
        if (this.stage) {
            const st = this.stage;
            st.skyMat.dispose();
            st.floorMat.dispose();
            st.pineGeo.dispose();
            st.pineMat.dispose();
            st.ribbonGeo1.dispose();
            st.ribbonPrimaryMat.dispose();
            st.ribbonGeo2.dispose();
            st.ribbonSecondaryMat.dispose();
            st.ribbonDustGeo.dispose();
            st.ribbonDustMat.dispose();
            st.topperFlareMat.dispose();
            st.polaroidEdgeMat.dispose();
            st.starGeo.dispose();
            st.starMat.dispose();
            st.snowGeo.dispose();
            st.snowMat.dispose();

            Object.values(st.ornamentMaterials).forEach((m) => m.dispose());
            st.giftEntries.forEach((g) => {
                g.mesh.userData.boxMat.dispose();
                g.mesh.userData.ribMat.dispose();
            });
            Object.values(st.toppers).forEach((rig) => {
                const ud = rig.userData;
                if (ud?.mat) ud.mat.dispose();
                if (ud?.coreMat) ud.coreMat.dispose();
                if (ud?.wireMat) ud.wireMat.dispose();
                if (ud?.ringMat1) ud.ringMat1.dispose();
                if (ud?.ringMat2) ud.ringMat2.dispose();
                if (ud?.heartMat) ud.heartMat.dispose();
            });
            st.orbitWords.forEach((w) => {
                w.sprite.material?.map?.dispose?.();
                w.sprite.material?.dispose?.();
            });
        }

        if (this.memoryCards) {
            this.memoryCards.forEach((c) => {
                c.tex?.dispose?.();
                c.frontMat?.dispose?.();
            });
            this.memoryCards.length = 0;
        }

        // 释放共享几何体与贴图
        if (this.shared) {
            Object.values(this.shared).forEach((res) => res?.dispose?.());
        }

        if (this.renderer) {
            this.renderer.dispose();
        }
    }
}
