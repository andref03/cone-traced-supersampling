/**
 * math_sdf.js
 * Mathematical primitives, CSG operators, SDF queries, and CTSS/SER/OIT bitmask math
 * Ported and adapted from cpp/shaders/ctss.frag & Assets/shaders/utils/
 */

export const MathSDF = {
    // 2D Vector operations
    dot2(v) { return v.x * v.x + v.y * v.y; },
    length(v) { return Math.hypot(v.x, v.y); },
    normalize(v) {
        const len = Math.hypot(v.x, v.y);
        return len > 1e-6 ? { x: v.x / len, y: v.y / len } : { x: 0, y: 0 };
    },
    sub(a, b) { return { x: a.x - b.x, y: a.y - b.y }; },
    add(a, b) { return { x: a.x + b.x, y: a.y + b.y }; },
    scale(v, s) { return { x: v.x * s, y: v.y * s }; },
    dot(a, b) { return a.x * b.x + a.y * b.y; },
    cross2d(a, b) { return a.x * b.y - a.y * b.x; },

    // Clamp and interpolation
    clamp(x, minVal, maxVal) { return Math.max(minVal, Math.min(maxVal, x)); },
    saturate(x) { return Math.max(0, Math.min(1, x)); },
    lerp(a, b, t) { return a + t * (b - a); },
    invLerp(from, to, value) { return (value - from) / (to - from); },
    remap(origFrom, origTo, targetFrom, targetTo, value) {
        const rel = this.clamp(this.invLerp(origFrom, origTo, value), 0, 1);
        return this.lerp(targetFrom, targetTo, rel);
    },

    // CSG Operators
    opUnion(d1, d2) { return Math.min(d1, d2); },
    opIntersection(d1, d2) { return Math.max(d1, d2); },
    opSubtraction(d1, d2) { return Math.max(d1, -d2); },

    // Polynomial smooth min (from math.cginc)
    opSmoothMin2(a, b, k = 15) {
        const safeK = Math.max(k, 0.001);
        const h = Math.max(safeK - Math.abs(a - b), 0.0) / safeK;
        return Math.min(a, b) - h * h * safeK * 0.25;
    },

    // 2D SDF Primitives
    sdCircle(p, center, r) {
        const d = this.sub(p, center);
        return this.length(d) - r;
    },

    sdBox(p, center, size, radius = 0) {
        const q = {
            x: Math.abs(p.x - center.x) - size.x + radius,
            y: Math.abs(p.y - center.y) - size.y + radius
        };
        const outside = this.length({ x: Math.max(q.x, 0), y: Math.max(q.y, 0) });
        const inside = Math.min(Math.max(q.x, q.y), 0);
        return outside + inside - radius;
    },

    sdSegment(p, a, b) {
        const pa = this.sub(p, a);
        const ba = this.sub(b, a);
        const h = this.clamp(this.dot(pa, ba) / this.dot(ba, ba), 0, 1);
        return this.length(this.sub(pa, this.scale(ba, h)));
    },

    // 2D Crease / Sharp Corner SDF (intersection of two half-planes)
    sdCrease(p, apex, angleRad = Math.PI / 4, length = 120) {
        const rel = this.sub(p, apex);
        const n1 = { x: Math.cos(angleRad), y: -Math.sin(angleRad) };
        const n2 = { x: -Math.cos(angleRad), y: -Math.sin(angleRad) };
        const d1 = this.dot(rel, n1);
        const d2 = this.dot(rel, n2);
        const dCrease = Math.max(d1, d2);
        const dBottom = rel.y - length;
        return Math.max(dCrease, dBottom);
    },

    // Composite scene evaluation for 2D visualizations
    sceneSDF(p, sceneType = 'default', customParams = {}) {
        if (sceneType === 'csg') {
            const cCenter = customParams.circleCenter || { x: 290, y: 200 };
            const cRad = customParams.circleRadius || 80;
            const bCenter = customParams.boxCenter || { x: 410, y: 215 };
            const bSize = customParams.boxSize || { x: 75, y: 65 };
            const dA = this.sdCircle(p, cCenter, cRad);
            const dB = this.sdBox(p, bCenter, bSize, 12);
            const op = customParams.op || 'smooth';
            if (op === 'union') return this.opUnion(dA, dB);
            if (op === 'intersect') return this.opIntersection(dA, dB);
            if (op === 'subtract') return this.opSubtraction(dA, dB);
            return this.opSmoothMin2(dA, dB, customParams.smoothK || 35);
        }

        if (sceneType === 'crease') {
            const apex = customParams.apex || { x: 320, y: 170 };
            const angle = customParams.angle || Math.PI / 3.5;
            return this.sdCrease(p, apex, angle, 200);
        }

        if (sceneType === 'silhouette') {
            const circleCenter = customParams.circleCenter || { x: 255, y: 175 };
            const circleRadius = customParams.circleRadius || 56;
            const boxCenter = customParams.boxCenter || { x: 365, y: 255 };
            const boxSize = customParams.boxSize || { x: 52, y: 52 };

            const dCircle = this.sdCircle(p, circleCenter, circleRadius);
            const dBox = this.sdBox(p, boxCenter, boxSize, 10);
            return this.opSmoothMin2(dCircle, dBox, 18);
        }

        // Default Stage 2 scene: sphere + rounded box
        const c1 = this.sdCircle(p, { x: 300, y: 190 }, 65);
        const b1 = this.sdBox(p, { x: 455, y: 235 }, { x: 55, y: 55 }, 8);
        return Math.min(c1, b1);
    },

    // Calculate normal via central differences (2D spatial gradient)
    calcNormal2D(p, sceneType = 'default', h = 1.0, customParams = {}) {
        const dx = this.sceneSDF({ x: p.x + h, y: p.y }, sceneType, customParams) -
                   this.sceneSDF({ x: p.x - h, y: p.y }, sceneType, customParams);
        const dy = this.sceneSDF({ x: p.x, y: p.y + h }, sceneType, customParams) -
                   this.sceneSDF({ x: p.x, y: p.y - h }, sceneType, customParams);
        return this.normalize({ x: dx, y: dy });
    },

    // Raw unnormalized gradient magnitude |∇f| to inspect Eikonal deviation
    calcGradientMag2D(p, sceneType = 'default', h = 1.0, customParams = {}) {
        const dx = (this.sceneSDF({ x: p.x + h, y: p.y }, sceneType, customParams) -
                    this.sceneSDF({ x: p.x - h, y: p.y }, sceneType, customParams)) / (2.0 * h);
        const dy = (this.sceneSDF({ x: p.x, y: p.y + h }, sceneType, customParams) -
                    this.sceneSDF({ x: p.x, y: p.y - h }, sceneType, customParams)) / (2.0 * h);
        return Math.hypot(dx, dy);
    },

    // Multi-scale normal & discrete Laplacian curvature (from ctss.frag calcNormalH4)
    calcNormalAndCurvature2D(p, sceneType = 'default', hMicro = 0.5, hMacro = 20.0, customParams = {}) {
        const nPrimary = this.calcNormal2D(p, sceneType, hMicro, customParams);
        const nLarge = this.calcNormal2D(p, sceneType, hMacro, customParams);

        const h0 = this.sceneSDF(p, sceneType, customParams);
        const h1 = this.sceneSDF({ x: p.x + hMacro, y: p.y }, sceneType, customParams);
        const h2 = this.sceneSDF({ x: p.x - hMacro, y: p.y }, sceneType, customParams);
        const h3 = this.sceneSDF({ x: p.x, y: p.y + hMacro }, sceneType, customParams);
        const h4 = this.sceneSDF({ x: p.x, y: p.y - hMacro }, sceneType, customParams);
        const curvature = (h1 + h2 + h3 + h4 - 4.0 * h0) / (hMacro * hMacro);

        const cosSim = this.dot(nPrimary, nLarge);

        return { nPrimary, nLarge, curvature, cosSim };
    },

    /**
     * Discrete 32-bit Visibility Mask Generator (from ctss.frag getVisibilityMask)
     * Maps circular cone cross-section into 6 horizontal rows with 4, 6, 6, 6, 6, 4 bits (32 bits total).
     */
    getVisibilityMask(coneOcclusion, normal2d) {
        const nx = Math.abs(normal2d.x) < 0.001 ? 0.001 * (normal2d.x < 0 ? -1 : 1) : normal2d.x;
        const ny = Math.abs(normal2d.y) < 0.001 ? 0.001 * (normal2d.y < 0 ? -1 : 1) : normal2d.y;

        const len = Math.hypot(nx, ny);
        const n = { x: nx / len, y: ny / len };

        // h = signed distance to boundary plane in normalized cone space [-1, 1]
        const h = -(1.0 - 2.0 * coneOcclusion);

        // Separating line: y = a*x + b
        const a = -n.x / n.y;
        const b = h * (n.y * n.y + n.x * n.x) / n.y;
        const t = 0.5 / a;

        const yLevels = [-1.0, -0.6, -0.2, 0.2, 0.6, 1.0];
        const vis = yLevels.map(y => this.saturate((y - b) * t + 0.5));

        const vis_r = (n.x > 0) ? -1.0 : 0.0;
        const shifts = vis.map(v => Math.floor(6.0 * (v + vis_r)));

        let mask_int = 0;
        const mask4 = 0x1E; // 0b00011110
        const mask6 = 0x3F; // 0b00111111

        const shiftVal = (x, nShift) => (nShift >= 0 ? (x << nShift) : (x >> -nShift)) & 0xFFFFFFFF;

        mask_int |= (shiftVal(mask6, shifts[0]) & mask4) << 27;
        mask_int |= (shiftVal(mask6, shifts[1]) & mask6) << 22;
        mask_int |= (shiftVal(mask6, shifts[2]) & mask6) << 16;
        mask_int |= (shiftVal(mask6, shifts[3]) & mask6) << 10;
        mask_int |= (shiftVal(mask6, shifts[4]) & mask6) << 4;
        mask_int |= (shiftVal(mask6, shifts[5]) & mask4) >>> 1;

        return {
            mask: mask_int >>> 0,
            lineA: a,
            lineB: b,
            h,
            norm2d: n
        };
    },

    // Count 1-bits in a 32-bit unsigned integer (popcount)
    bitCountOnes(num) {
        let n = num >>> 0;
        n = n - ((n >>> 1) & 0x55555555);
        n = (n & 0x33333333) + ((n >>> 2) & 0x33333333);
        return (((n + (n >>> 4)) & 0x0F0F0F0F) * 0x01010101) >>> 24;
    },

    /**
     * K-Bitmasks Order-Independent Transparency Accumulator (from ctss.frag lines 1089-1105)
     * Claims L out of K bitmask slots for each covered bit in geomMask.
     * Returns detailed allocation record so the visualizer can color-code every slot.
     */
    accumulateKBitmasks(kMasks, kOwners, geomMask, alpha, K = 4, ownerId = 1) {
        const L = alpha >= 0.99 ? K : Math.max(1, Math.round(alpha * K));
        let addedBits = 0;
        const perSlotClaimed = new Array(K).fill(0);

        for (let l = 0; l < L; l++) {
            for (let k = 0; k < K; k++) {
                const available = (geomMask & ~kMasks[k]) >>> 0;
                if (available !== 0) {
                    kMasks[k] = (kMasks[k] | available) >>> 0;
                    perSlotClaimed[k] = (perSlotClaimed[k] | available) >>> 0;
                    if (kOwners && kOwners[k]) {
                        for (let bit = 0; bit < 32; bit++) {
                            if ((available & (1 << bit)) !== 0) {
                                kOwners[k][bit] = ownerId;
                            }
                        }
                    }
                    addedBits += this.bitCountOnes(available);
                    break;
                }
            }
        }

        return {
            L,
            addedBits,
            weight: addedBits / (K * 32),
            perSlotClaimed
        };
    }
};
