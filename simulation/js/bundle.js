(() => {

// --- FILE: simulation/js/math_sdf.js ---
/**
 * math_sdf.js
 * Mathematical primitives, CSG operators, SDF queries, and CTSS/SER/OIT bitmask math
 * Ported and adapted from cpp/shaders/ctss.frag & Assets/shaders/utils/
 */

const MathSDF = {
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

// --- FILE: simulation/js/animation_sdf.js ---
/**
 * animation_sdf.js
 * Stage 1: Signed Distance Fields (SDFs), CSG Operators, Isolines & Spatial Gradients
 */


class SDFLabAnimation {
    constructor(canvas, options = {}) {
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');

        // Interactive scene handles
        this.circleCenter = { x: 250, y: 195 };
        this.circleRadius = 78;
        this.boxCenter = { x: 375, y: 215 };
        this.boxSize = { x: 72, y: 62 };
        this.probePos = { x: 145, y: 120 };

        this.dragging = null; // 'circle' | 'box' | 'probe' | null

        this.params = {
            csgOp: 'smooth',       // 'union' | 'intersect' | 'subtract' | 'smooth'
            smoothK: 36,           // Smooth union k
            isolineStep: 20,       // Contour ring spacing (px)
            showField: true,       // Draw scalar field heatmap & isolines
            showProbeCircle: true  // Draw unbounding circle & gradient normal
        };

        // Cached offscreen buffer for crisp 60fps scalar field heatmap
        this.fieldScale = 2; // Evaluate every 2x2 px block for instant interactivity
        this.fieldCanvas = document.createElement('canvas');
        this.fieldCanvas.width = Math.floor(canvas.width / this.fieldScale);
        this.fieldCanvas.height = Math.floor(canvas.height / this.fieldScale);
        this.fieldCtx = this.fieldCanvas.getContext('2d');
        this.fieldDirty = true;

        this.setupEvents();
    }

    setParam(key, val) {
        if (this.params[key] !== undefined) {
            this.params[key] = val;
            if (key === 'csgOp' || key === 'smoothK' || key === 'isolineStep' || key === 'showField') {
                this.fieldDirty = true;
            }
        }
    }

    getCustomParams() {
        return {
            circleCenter: this.circleCenter,
            circleRadius: this.circleRadius,
            boxCenter: this.boxCenter,
            boxSize: this.boxSize,
            op: this.params.csgOp,
            smoothK: this.params.smoothK
        };
    }

    setupEvents() {
        const getPos = (e) => {
            const rect = this.canvas.getBoundingClientRect();
            const scaleX = this.canvas.width / rect.width;
            const scaleY = this.canvas.height / rect.height;
            return {
                x: (e.clientX - rect.left) * scaleX,
                y: (e.clientY - rect.top) * scaleY
            };
        };

        this.canvas.addEventListener('mousedown', (e) => {
            const p = getPos(e);
            if (Math.hypot(p.x - this.probePos.x, p.y - this.probePos.y) < 18) {
                this.dragging = 'probe';
            } else if (Math.hypot(p.x - this.circleCenter.x, p.y - this.circleCenter.y) < 24) {
                this.dragging = 'circle';
            } else if (Math.hypot(p.x - this.boxCenter.x, p.y - this.boxCenter.y) < 24) {
                this.dragging = 'box';
            } else {
                // Click anywhere empty to jump probe there and start dragging
                this.probePos = {
                    x: MathSDF.clamp(p.x, 20, this.canvas.width - 20),
                    y: MathSDF.clamp(p.y, 20, this.canvas.height - 20)
                };
                this.dragging = 'probe';
            }
        });

        window.addEventListener('mousemove', (e) => {
            if (!this.dragging) return;
            const p = getPos(e);
            const clamped = {
                x: MathSDF.clamp(p.x, 25, this.canvas.width - 25),
                y: MathSDF.clamp(p.y, 25, this.canvas.height - 25)
            };
            if (this.dragging === 'probe') {
                this.probePos = clamped;
            } else if (this.dragging === 'circle') {
                this.circleCenter = clamped;
                this.fieldDirty = true;
            } else if (this.dragging === 'box') {
                this.boxCenter = clamped;
                this.fieldDirty = true;
            }
        });

        window.addEventListener('mouseup', () => {
            this.dragging = null;
        });
    }

    update(dt) {
        if (this.fieldDirty && this.params.showField) {
            this.rebuildFieldCache();
            this.fieldDirty = false;
        }
    }

    rebuildFieldCache() {
        const fw = this.fieldCanvas.width;
        const fh = this.fieldCanvas.height;
        const imgData = this.fieldCtx.createImageData(fw, fh);
        const data = imgData.data;
        const custom = this.getCustomParams();
        const iso = Math.max(4, this.params.isolineStep);
        const s = this.fieldScale;

        for (let py = 0; py < fh; py++) {
            const wy = py * s + s * 0.5;
            for (let px = 0; px < fw; px++) {
                const wx = px * s + s * 0.5;
                const d = MathSDF.sceneSDF({ x: wx, y: wy }, 'csg', custom);

                // Inigo Quilez-inspired SDF visualization palette
                let r, g, b;
                if (d > 0) {
                    // Exterior: deep ocean slate-blue
                    const fade = 1.0 - Math.exp(-0.012 * d);
                    r = 12 + fade * 10;
                    g = 38 + fade * 55;
                    b = 78 + fade * 88;
                } else {
                    // Interior: rich rose-crimson
                    const fade = 1.0 - Math.exp(0.018 * d);
                    r = 125 - fade * 45;
                    g = 28 - fade * 12;
                    b = 58 - fade * 18;
                }

                // Contour rings
                const ring = Math.cos((d / iso) * Math.PI * 2.0);
                const isoLine = Math.pow(Math.max(0, ring), 16.0);
                const nearFactor = 0.8 + 0.2 * Math.exp(-0.008 * Math.abs(d));
                r *= nearFactor;
                g *= nearFactor;
                b *= nearFactor;

                r += isoLine * (d > 0 ? 55 : 40);
                g += isoLine * (d > 0 ? 95 : 22);
                b += isoLine * (d > 0 ? 120 : 35);

                // Crisp zero-level boundary curve (d ≈ 0)
                if (Math.abs(d) < 1.8) {
                    const edge = 1.0 - Math.abs(d) / 1.8;
                    r = MathSDF.lerp(r, 248, edge);
                    g = MathSDF.lerp(g, 250, edge);
                    b = MathSDF.lerp(b, 252, edge);
                }

                const idx = (py * fw + px) * 4;
                data[idx] = MathSDF.clamp(Math.round(r), 0, 255);
                data[idx + 1] = MathSDF.clamp(Math.round(g), 0, 255);
                data[idx + 2] = MathSDF.clamp(Math.round(b), 0, 255);
                data[idx + 3] = 255;
            }
        }
        this.fieldCtx.putImageData(imgData, 0, 0);
    }

    render() {
        const ctx = this.ctx;
        const w = this.canvas.width;
        const h = this.canvas.height;

        ctx.clearRect(0, 0, w, h);

        // 1. Background scalar field or subtle grid
        if (this.params.showField) {
            ctx.save();
            ctx.imageSmoothingEnabled = true;
            ctx.drawImage(this.fieldCanvas, 0, 0, w, h);
            ctx.restore();
        } else {
            ctx.fillStyle = '#020617';
            ctx.fillRect(0, 0, w, h);
        }

        // Subtle coordinate grid overlay
        ctx.strokeStyle = this.params.showField ? 'rgba(255, 255, 255, 0.05)' : '#1e293b';
        ctx.lineWidth = 1;
        for (let x = 0; x < w; x += 40) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
        for (let y = 0; y < h; y += 40) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }

        // Dashed ghost outlines of individual primitives A and B
        ctx.save();
        ctx.setLineDash([5, 5]);
        ctx.lineWidth = 1.5;

        ctx.strokeStyle = 'rgba(56, 189, 248, 0.65)';
        ctx.beginPath();
        ctx.arc(this.circleCenter.x, this.circleCenter.y, this.circleRadius, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = 'rgba(168, 85, 247, 0.65)';
        ctx.beginPath();
        ctx.roundRect(
            this.boxCenter.x - this.boxSize.x,
            this.boxCenter.y - this.boxSize.y,
            this.boxSize.x * 2,
            this.boxSize.y * 2,
            12
        );
        ctx.stroke();
        ctx.restore();

        // Shape A & B draggable center handles
        this.drawShapeHandle(ctx, this.circleCenter, 'A: Circle', '#38bdf8');
        this.drawShapeHandle(ctx, this.boxCenter, 'B: Box', '#a855f7');

        // 2. Probe Evaluation
        const custom = this.getCustomParams();
        const dProbe = MathSDF.sceneSDF(this.probePos, 'csg', custom);
        const absD = Math.abs(dProbe);
        const normal = MathSDF.calcNormal2D(this.probePos, 'csg', 1.0, custom);
        const gradMag = MathSDF.calcGradientMag2D(this.probePos, 'csg', 1.0, custom);

        if (this.params.showProbeCircle) {
            const isInside = dProbe < 0;
            const ringColor = isInside ? '#f43f5e' : '#fbbf24';
            const fillColor = isInside ? 'rgba(244, 63, 94, 0.14)' : 'rgba(251, 191, 36, 0.12)';

            // Unbounding circle of radius |d|
            if (absD > 1.0) {
                ctx.beginPath();
                ctx.arc(this.probePos.x, this.probePos.y, absD, 0, Math.PI * 2);
                ctx.fillStyle = fillColor;
                ctx.fill();
                ctx.strokeStyle = ringColor;
                ctx.lineWidth = 2;
                ctx.stroke();
            }

            // Nearest boundary point: p_closest = p - d * n
            const closest = MathSDF.sub(this.probePos, MathSDF.scale(normal, dProbe));

            ctx.save();
            ctx.strokeStyle = '#94a3b8';
            ctx.lineWidth = 1.5;
            ctx.setLineDash([4, 4]);
            ctx.beginPath();
            ctx.moveTo(this.probePos.x, this.probePos.y);
            ctx.lineTo(closest.x, closest.y);
            ctx.stroke();
            ctx.restore();

            // Nearest surface marker
            ctx.beginPath();
            ctx.arc(closest.x, closest.y, 4.5, 0, Math.PI * 2);
            ctx.fillStyle = '#f8fafc';
            ctx.fill();

            // Surface Normal Vector ∇f(p) from probe
            const nEnd = MathSDF.add(this.probePos, MathSDF.scale(normal, 42));
            this.drawArrow(ctx, this.probePos, nEnd, '#10b981', '∇f(p)');

            // Distance readout badge near probe
            ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
            ctx.strokeStyle = ringColor;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.roundRect(this.probePos.x + 12, this.probePos.y - 32, 118, 22, 5);
            ctx.fill();
            ctx.stroke();

            ctx.fillStyle = ringColor;
            ctx.font = 'bold 11px monospace';
            const signStr = dProbe >= 0 ? '+' : '';
            ctx.fillText(`d = ${signStr}${dProbe.toFixed(1)} px`, this.probePos.x + 18, this.probePos.y - 17);
        }

        // Probe handle itself
        ctx.beginPath();
        ctx.arc(this.probePos.x, this.probePos.y, 8, 0, Math.PI * 2);
        ctx.fillStyle = '#fbbf24';
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = '#f8fafc';
        ctx.font = 'bold 11px sans-serif';
        ctx.fillText('Probe p', this.probePos.x - 20, this.probePos.y + 22);

        // 3. Telemetry HUD Inset
        this.drawTelemetryHUD(ctx, w, h, dProbe, normal, gradMag, custom);
    }

    drawShapeHandle(ctx, pos, label, color) {
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, 6.5, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 2;
        ctx.stroke();

        ctx.fillStyle = '#e2e8f0';
        ctx.font = 'bold 11px sans-serif';
        ctx.fillText(label, pos.x + 10, pos.y + 4);
    }

    drawArrow(ctx, start, end, color, label) {
        ctx.strokeStyle = color;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(start.x, start.y);
        ctx.lineTo(end.x, end.y);
        ctx.stroke();

        const angle = Math.atan2(end.y - start.y, end.x - start.x);
        const head = 8;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(end.x, end.y);
        ctx.lineTo(end.x - head * Math.cos(angle - Math.PI / 6), end.y - head * Math.sin(angle - Math.PI / 6));
        ctx.lineTo(end.x - head * Math.cos(angle + Math.PI / 6), end.y - head * Math.sin(angle + Math.PI / 6));
        ctx.closePath();
        ctx.fill();

        if (label) {
            ctx.font = 'bold 11px monospace';
            ctx.fillText(label, end.x + 6, end.y + 4);
        }
    }

    drawTelemetryHUD(ctx, w, h, dProbe, normal, gradMag, custom) {
        const dw = 232;
        const dh = 152;
        const dx = w - dw - 14;
        const dy = 14;

        ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.roundRect(dx, dy, dw, dh, 8);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#f8fafc';
        ctx.font = 'bold 11px sans-serif';
        ctx.fillText('Live SDF Probe Telemetry', dx + 12, dy + 20);

        const opLabels = {
            union: 'min(dA, dB)',
            intersect: 'max(dA, dB)',
            subtract: 'max(dA, -dB)',
            smooth: `smin(dA, dB, k=${this.params.smoothK})`
        };

        const dA = MathSDF.sdCircle(this.probePos, custom.circleCenter, custom.circleRadius);
        const dB = MathSDF.sdBox(this.probePos, custom.boxCenter, custom.boxSize, 12);

        ctx.font = '11px monospace';
        ctx.fillStyle = '#38bdf8';
        ctx.fillText(`dA (Circle): ${dA.toFixed(1)} px`, dx + 12, dy + 42);
        ctx.fillStyle = '#a855f7';
        ctx.fillText(`dB (Box):    ${dB.toFixed(1)} px`, dx + 12, dy + 58);

        ctx.fillStyle = '#94a3b8';
        ctx.fillText(`Op: ${opLabels[this.params.csgOp]}`, dx + 12, dy + 78);

        const stateColor = Math.abs(dProbe) < 2.0 ? '#f8fafc' : (dProbe > 0 ? '#fbbf24' : '#f43f5e');
        const stateLabel = Math.abs(dProbe) < 2.0 ? 'SURFACE (d≈0)' : (dProbe > 0 ? 'OUTSIDE (d>0)' : 'INSIDE (d<0)');
        ctx.fillStyle = stateColor;
        ctx.fillText(`f(p) = ${dProbe.toFixed(1)} [${stateLabel}]`, dx + 12, dy + 98);

        ctx.fillStyle = '#10b981';
        ctx.fillText(`∇f = (${normal.x.toFixed(2)}, ${normal.y.toFixed(2)})`, dx + 12, dy + 118);

        const eikonalOk = Math.abs(gradMag - 1.0) < 0.08;
        ctx.fillStyle = eikonalOk ? '#6ee7b7' : '#fbbf24';
        ctx.fillText(`|∇f| = ${gradMag.toFixed(2)} ${eikonalOk ? '(Exact)' : '(Non-Eikonal)'}`, dx + 12, dy + 136);
    }
}

// --- FILE: simulation/js/animation_sphere.js ---
/**
 * animation_sphere.js
 * Stage 2: Classical Sphere Tracing (Hart 1996) and the Root Cause of Aliasing
 */


class SphereTracingAnimation {
    constructor(canvas, options = {}) {
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
        this.stepIndex = 0;
        this.maxSteps = 18;
        this.isPlaying = true;
        this.stepTimer = 0;
        this.stepInterval = 750; // ms per step in auto-play

        // Virtual camera & ray setup
        this.rayOrigin = { x: 80, y: 220 };
        this.rayTarget = { x: 350, y: 145 };
        this.isDraggingOrigin = false;
        this.isDraggingTarget = false;

        // Settings / Parameters
        this.params = {
            stepSizeMult: 1.0,
            showSDFField: true,
            showPixelSensor: true,
            enableSSAA: false, // 4x SSAA comparison toggle
            numSSAARays: 4
        };

        this.steps = [];
        this.ssaaRays = [];
        this.calculateSteps();
        this.setupEvents();
    }

    setParam(key, val) {
        if (this.params[key] !== undefined) {
            this.params[key] = val;
            this.calculateSteps();
        }
    }

    calculateSteps() {
        this.steps = [];
        const dir = MathSDF.normalize(MathSDF.sub(this.rayTarget, this.rayOrigin));
        let p = { ...this.rayOrigin };
        let totalDist = 0;
        const maxDist = 640;
        const eps = 1.0;

        for (let i = 0; i < this.maxSteps; i++) {
            const rawDist = MathSDF.sceneSDF(p, 'default');
            const dist = rawDist * this.params.stepSizeMult;
            this.steps.push({
                index: i,
                pos: { ...p },
                rawDist,
                radius: Math.max(0, rawDist),
                stepLen: Math.max(0, dist),
                hit: rawDist < eps,
                totalDist
            });

            if (rawDist < eps || totalDist > maxDist) break;

            const step = Math.max(dist, 1.0);
            p = MathSDF.add(p, MathSDF.scale(dir, step));
            totalDist += step;
        }

        // Calculate 4x SSAA rays if enabled
        this.ssaaRays = [];
        const perp = { x: -dir.y, y: dir.x };
        const offsets = [-12, -4, 4, 12]; // 4 parallel subpixel rays

        offsets.forEach((offset) => {
            const subOrigin = MathSDF.add(this.rayOrigin, MathSDF.scale(perp, offset));
            const subTarget = MathSDF.add(this.rayTarget, MathSDF.scale(perp, offset));
            const subDir = MathSDF.normalize(MathSDF.sub(subTarget, subOrigin));

            let subP = { ...subOrigin };
            let subDistTotal = 0;
            let subHit = false;
            let subSteps = 0;

            for (let s = 0; s < this.maxSteps; s++) {
                subSteps++;
                const d = MathSDF.sceneSDF(subP, 'default');
                if (d < eps) { subHit = true; break; }
                if (subDistTotal > maxDist) break;
                const step = Math.max(d * this.params.stepSizeMult, 1.0);
                subP = MathSDF.add(subP, MathSDF.scale(subDir, step));
                subDistTotal += step;
            }

            this.ssaaRays.push({
                origin: subOrigin,
                end: subP,
                hit: subHit,
                steps: subSteps,
                color: subHit ? '#f43f5e' : '#38bdf8'
            });
        });
    }

    setupEvents() {
        const getPos = (e) => {
            const rect = this.canvas.getBoundingClientRect();
            const scaleX = this.canvas.width / rect.width;
            const scaleY = this.canvas.height / rect.height;
            return {
                x: (e.clientX - rect.left) * scaleX,
                y: (e.clientY - rect.top) * scaleY
            };
        };

        this.canvas.addEventListener('mousedown', (e) => {
            const p = getPos(e);
            if (Math.hypot(p.x - this.rayOrigin.x, p.y - this.rayOrigin.y) < 20) {
                this.isDraggingOrigin = true;
            } else if (Math.hypot(p.x - this.rayTarget.x, p.y - this.rayTarget.y) < 20) {
                this.isDraggingTarget = true;
            }
        });

        window.addEventListener('mousemove', (e) => {
            if (!this.isDraggingOrigin && !this.isDraggingTarget) return;
            const p = getPos(e);
            if (this.isDraggingOrigin) {
                this.rayOrigin = { x: MathSDF.clamp(p.x, 20, 220), y: MathSDF.clamp(p.y, 40, 360) };
            } else if (this.isDraggingTarget) {
                this.rayTarget = { x: MathSDF.clamp(p.x, 250, 560), y: MathSDF.clamp(p.y, 40, 360) };
            }
            this.calculateSteps();
        });

        window.addEventListener('mouseup', () => {
            this.isDraggingOrigin = false;
            this.isDraggingTarget = false;
        });
    }

    stepForward() {
        if (this.stepIndex < this.steps.length) {
            this.stepIndex++;
        } else {
            this.stepIndex = 0;
        }
    }

    stepBackward() {
        this.stepIndex = Math.max(0, this.stepIndex - 1);
    }

    togglePlay(play) {
        this.isPlaying = play !== undefined ? play : !this.isPlaying;
    }

    update(dt) {
        if (this.isPlaying) {
            this.stepTimer += dt;
            if (this.stepTimer >= this.stepInterval) {
                this.stepTimer = 0;
                this.stepForward();
            }
        }
    }

    render() {
        const ctx = this.ctx;
        const w = this.canvas.width;
        const h = this.canvas.height;

        ctx.clearRect(0, 0, w, h);

        // 1. Background coordinate grid
        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 1;
        const gridSize = 40;
        for (let x = 0; x < w; x += gridSize) {
            ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
        }
        for (let y = 0; y < h; y += gridSize) {
            ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
        }

        // 2. Scene SDF geometry
        this.drawSDFGeometry(ctx);

        // 3. Brute-Force SSAA rays if enabled
        if (this.params.enableSSAA && this.ssaaRays.length > 0) {
            this.ssaaRays.forEach((ray, i) => {
                ctx.strokeStyle = ray.color;
                ctx.lineWidth = 1.6;
                ctx.setLineDash([4, 4]);
                ctx.beginPath();
                ctx.moveTo(ray.origin.x, ray.origin.y);
                ctx.lineTo(ray.end.x, ray.end.y);
                ctx.stroke();
                ctx.setLineDash([]);

                ctx.beginPath();
                ctx.arc(ray.end.x, ray.end.y, 3.5, 0, Math.PI * 2);
                ctx.fillStyle = ray.color;
                ctx.fill();
            });
        }

        // 4. Primary ray steps & Hart unbounding circles
        const visibleStepCount = Math.max(1, Math.min(this.stepIndex, this.steps.length));
        const dir = MathSDF.normalize(MathSDF.sub(this.rayTarget, this.rayOrigin));

        if (this.steps.length > 0) {
            const currentStep = this.steps[visibleStepCount - 1] || this.steps[0];
            ctx.strokeStyle = '#38bdf8';
            ctx.lineWidth = 2.5;
            ctx.beginPath();
            ctx.moveTo(this.rayOrigin.x, this.rayOrigin.y);
            ctx.lineTo(currentStep.pos.x, currentStep.pos.y);
            ctx.stroke();

            // Future dashed line
            ctx.strokeStyle = 'rgba(56, 189, 248, 0.25)';
            ctx.setLineDash([6, 6]);
            ctx.beginPath();
            ctx.moveTo(currentStep.pos.x, currentStep.pos.y);
            ctx.lineTo(this.rayOrigin.x + dir.x * 620, this.rayOrigin.y + dir.y * 620);
            ctx.stroke();
            ctx.setLineDash([]);
        }

        for (let i = 0; i < visibleStepCount; i++) {
            const step = this.steps[i];
            const isLatest = (i === visibleStepCount - 1);

            ctx.beginPath();
            ctx.arc(step.pos.x, step.pos.y, step.radius, 0, Math.PI * 2);
            ctx.strokeStyle = isLatest ? '#fbbf24' : 'rgba(251, 191, 36, 0.32)';
            ctx.lineWidth = isLatest ? 2 : 1;
            ctx.stroke();

            ctx.fillStyle = isLatest ? 'rgba(251, 191, 36, 0.14)' : 'rgba(251, 191, 36, 0.03)';
            ctx.fill();

            ctx.beginPath();
            ctx.arc(step.pos.x, step.pos.y, 4, 0, Math.PI * 2);
            ctx.fillStyle = step.hit ? '#f43f5e' : (isLatest ? '#f59e0b' : '#94a3b8');
            ctx.fill();

            ctx.fillStyle = step.hit ? '#f43f5e' : (isLatest ? '#fbbf24' : '#64748b');
            ctx.font = '11px monospace';
            const tag = step.hit ? `HIT! (d=${step.radius.toFixed(1)})` : `p${i} (d=${step.radius.toFixed(1)})`;
            ctx.fillText(tag, step.pos.x + 8, step.pos.y - 8);
        }

        // 5. Interactive Handles
        ctx.beginPath();
        ctx.arc(this.rayOrigin.x, this.rayOrigin.y, 8, 0, Math.PI * 2);
        ctx.fillStyle = '#06b6d4';
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = '#e2e8f0';
        ctx.font = 'bold 12px sans-serif';
        ctx.fillText('Ray Origin (ro)', this.rayOrigin.x - 32, this.rayOrigin.y - 14);

        ctx.beginPath();
        ctx.arc(this.rayTarget.x, this.rayTarget.y, 6.5, 0, Math.PI * 2);
        ctx.fillStyle = '#a855f7';
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.fillStyle = '#cbd5e1';
        ctx.font = '11px sans-serif';
        ctx.fillText('Direction Target', this.rayTarget.x + 10, this.rayTarget.y + 4);

        // 6. Pixel Grid Sensor Inset & Compute Cost Telemetry
        if (this.params.showPixelSensor) {
            this.drawPixelSensorInset(ctx, w, h);
        }
    }

    drawSDFGeometry(ctx) {
        const c1 = { x: 300, y: 190, r: 65 };
        const b1 = { x: 455, y: 235, w: 55, h: 55 };

        ctx.beginPath();
        ctx.arc(c1.x, c1.y, c1.r, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(30, 41, 59, 0.72)';
        ctx.fill();
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2.5;
        ctx.stroke();

        ctx.beginPath();
        ctx.roundRect(b1.x - b1.w, b1.y - b1.h, b1.w * 2, b1.h * 2, 8);
        ctx.fillStyle = 'rgba(30, 41, 59, 0.72)';
        ctx.fill();
        ctx.strokeStyle = '#818cf8';
        ctx.lineWidth = 2.5;
        ctx.stroke();

        ctx.fillStyle = '#94a3b8';
        ctx.font = '12px sans-serif';
        ctx.fillText('SDF Sphere (Solid)', c1.x - 52, c1.y + 4);
        ctx.fillText('SDF Box (Solid)', b1.x - 42, b1.y + 4);
    }

    drawPixelSensorInset(ctx, w, h) {
        const insetW = 205;
        const insetH = 186;
        const insetX = w - insetW - 14;
        const insetY = 14;

        ctx.fillStyle = 'rgba(15, 23, 42, 0.93)';
        ctx.strokeStyle = '#475569';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.roundRect(insetX, insetY, insetW, insetH, 8);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#f8fafc';
        ctx.font = 'bold 11px sans-serif';
        ctx.fillText('Pixel Output & Compute Cost', insetX + 12, insetY + 20);

        const lastStep = this.steps[this.steps.length - 1];
        const isHit = lastStep && lastStep.hit;

        // 3x3 pixel grid
        const cellSize = 32;
        const startX = insetX + 18;
        const startY = insetY + 32;

        for (let row = 0; row < 3; row++) {
            for (let col = 0; col < 3; col++) {
                const px = startX + col * cellSize;
                const py = startY + row * cellSize;
                const isCenter = (row === 1 && col === 1);

                ctx.strokeStyle = isCenter ? '#38bdf8' : '#334155';
                ctx.lineWidth = isCenter ? 2 : 1;

                if (isCenter) {
                    if (this.params.enableSSAA && this.ssaaRays.length === 4) {
                        // Draw 2x2 subpixel swatches inside center pixel
                        const half = cellSize / 2;
                        this.ssaaRays.forEach((r, idx) => {
                            const sx = px + (idx % 2) * half;
                            const sy = py + Math.floor(idx / 2) * half;
                            ctx.fillStyle = r.hit ? '#f43f5e' : '#0f172a';
                            ctx.fillRect(sx, sy, half, half);
                        });
                    } else {
                        ctx.fillStyle = isHit ? '#f43f5e' : '#0f172a';
                        ctx.fillRect(px, py, cellSize, cellSize);
                    }
                } else {
                    ctx.fillStyle = (row >= 1 && col === 2) ? 'rgba(244, 63, 94, 0.5)' : '#0f172a';
                    ctx.fillRect(px, py, cellSize, cellSize);
                }
                ctx.strokeRect(px, py, cellSize, cellSize);
            }
        }

        // Right of grid: SSAA breakdown or 1-bit aliasing status
        const hitCount = this.ssaaRays.filter(r => r.hit).length;
        const totalSSAASteps = this.ssaaRays.reduce((acc, r) => acc + r.steps, 0);

        ctx.font = '10px monospace';
        if (this.params.enableSSAA) {
            const pct = Math.round((hitCount / 4) * 100);
            ctx.fillStyle = '#a5f3fc';
            ctx.fillText(`4x SSAA`, insetX + 124, insetY + 48);
            ctx.fillStyle = '#fbbf24';
            ctx.fillText(`Hits: ${hitCount}/4`, insetX + 124, insetY + 64);
            ctx.fillStyle = '#10b981';
            ctx.fillText(`Fill: ${pct}%`, insetX + 124, insetY + 80);

            ctx.fillStyle = '#f8fafc';
            ctx.fillText(`Decision: Blended ${pct}% shade`, insetX + 12, insetY + 148);
            ctx.fillStyle = '#f43f5e';
            ctx.fillText(`Cost: ${totalSSAASteps} SDF evals (4 rays!)`, insetX + 12, insetY + 166);
        } else {
            ctx.fillStyle = isHit ? '#f43f5e' : '#38bdf8';
            ctx.fillText(`1-Ray AA`, insetX + 124, insetY + 48);
            ctx.fillStyle = '#94a3b8';
            ctx.fillText(`Binary`, insetX + 124, insetY + 64);
            ctx.fillText(`0% or 100%`, insetX + 124, insetY + 80);

            ctx.fillStyle = isHit ? '#f43f5e' : '#38bdf8';
            ctx.fillText(isHit ? 'Center: 100% HIT (Jagged!)' : 'Center: 0% MISS (Binary!)', insetX + 12, insetY + 148);
            ctx.fillStyle = '#fbbf24';
            ctx.fillText(`Cost: ${this.steps.length} SDF evals (1 ray)`, insetX + 12, insetY + 166);
        }
    }
}

// --- FILE: simulation/js/animation_ctss.js ---
/**
 * animation_ctss.js
 * Stage 3: Cone-Traced Supersampling (CTSS) & the 32-Bit Visibility Bitmask
 */


class CTSSAnimation {
    constructor(canvas, bitmaskCanvas, options = {}) {
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
        this.bitmaskCanvas = bitmaskCanvas;
        this.bitmaskCtx = bitmaskCanvas ? bitmaskCanvas.getContext('2d') : null;

        this.isPlaying = true;
        this.progress = 0.0; // 0.0 to 1.0 along ray
        this.speed = 0.24;

        // Cone parameters matching cpp/shaders/ctss.frag
        this.params = {
            tanTheta: 0.065,         // cone expansion rate
            pixelMult: 1.0,          // multiplier for pixel diagonal
            occlusionSoft: 0.0,      // OCCLUSION_SOFT
            occlusionHard: 0.5,      // OCCLUSION_HARD
            occlusionStop: 0.99,     // OCCLUSION_STOP
            maxSamples: 8,
            coneRadStepMult: 0.5,
            showBitmaskDetails: true
        };

        // Coordinates tuned for 510x400 canvas so ray & smooth silhouette sit cleanly inside
        this.rayOrigin = { x: 48, y: 215 };
        this.rayTarget = { x: 305, y: 122 };

        this.samples = [];
        this.currentOcclusion = 0;
        this.currentMaskInfo = null;
        this.accumulatedMask = 0;
        this.bitOwners = new Int8Array(32).fill(-1);
        this.hasFullHit = false;

        // Pre-render exact smooth silhouette SDF boundary onto an offscreen canvas
        this.geomCanvas = document.createElement('canvas');
        this.geomCanvas.width = canvas.width;
        this.geomCanvas.height = canvas.height;
        this.buildGeometryCache();

        this.setupEvents();
    }

    setParam(key, val) {
        if (this.params[key] !== undefined) {
            this.params[key] = val;
        }
    }

    buildGeometryCache() {
        const gctx = this.geomCanvas.getContext('2d');
        const w = this.geomCanvas.width;
        const h = this.geomCanvas.height;
        const img = gctx.createImageData(w, h);
        const data = img.data;

        for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
                const d = MathSDF.sceneSDF({ x, y }, 'silhouette');
                const idx = (y * w + x) * 4;
                if (d < 0) {
                    // Solid interior
                    data[idx] = 30;
                    data[idx + 1] = 41;
                    data[idx + 2] = 68;
                    data[idx + 3] = 215;
                }
                if (Math.abs(d) < 1.8) {
                    // Bright crisp contour isoline at d=0
                    const edge = 1.0 - Math.abs(d) / 1.8;
                    data[idx] = Math.round(MathSDF.lerp(data[idx], 129, edge));
                    data[idx + 1] = Math.round(MathSDF.lerp(data[idx + 1], 140, edge));
                    data[idx + 2] = Math.round(MathSDF.lerp(data[idx + 2], 248, edge));
                    data[idx + 3] = Math.round(MathSDF.lerp(data[idx + 3], 255, edge));
                }
            }
        }
        gctx.putImageData(img, 0, 0);
    }

    setupEvents() {
        const getPos = (e) => {
            const rect = this.canvas.getBoundingClientRect();
            const scaleX = this.canvas.width / rect.width;
            const scaleY = this.canvas.height / rect.height;
            return {
                x: (e.clientX - rect.left) * scaleX,
                y: (e.clientY - rect.top) * scaleY
            };
        };

        let draggingOrigin = false;
        let draggingTarget = false;

        this.canvas.addEventListener('mousedown', (e) => {
            const p = getPos(e);
            if (Math.hypot(p.x - this.rayOrigin.x, p.y - this.rayOrigin.y) < 18) {
                draggingOrigin = true;
            } else if (Math.hypot(p.x - this.rayTarget.x, p.y - this.rayTarget.y) < 18) {
                draggingTarget = true;
            }
        });

        window.addEventListener('mousemove', (e) => {
            if (!draggingOrigin && !draggingTarget) return;
            const p = getPos(e);
            if (draggingOrigin) {
                this.rayOrigin = { x: MathSDF.clamp(p.x, 20, 170), y: MathSDF.clamp(p.y, 40, 360) };
            } else if (draggingTarget) {
                this.rayTarget = { x: MathSDF.clamp(p.x, 200, 480), y: MathSDF.clamp(p.y, 35, 365) };
            }
        });

        window.addEventListener('mouseup', () => {
            draggingOrigin = false;
            draggingTarget = false;
        });
    }

    update(dt) {
        if (this.isPlaying) {
            this.progress += (dt / 1000) * this.speed;
            if (this.progress > 1.0) {
                this.progress = 0.0;
            }
        }
        this.simulateConeTrace();
    }

    simulateConeTrace() {
        this.samples = [];
        this.accumulatedMask = 0;
        this.bitOwners.fill(-1);
        this.hasFullHit = false;

        const dir = MathSDF.normalize(MathSDF.sub(this.rayTarget, this.rayOrigin));
        const maxDist = 445;
        const currentDist = Math.max(12, this.progress * maxDist);

        let t = 12;
        let hasHitP = false;
        let hardHitP = false;
        let actualEndDist = currentDist;

        while (t < currentDist && this.samples.length < this.params.maxSamples) {
            const p = MathSDF.add(this.rayOrigin, MathSDF.scale(dir, t));
            const h = MathSDF.sceneSDF(p, 'silhouette');
            const coneRad = t * this.params.tanTheta * this.params.pixelMult;
            const coneOcclusion = MathSDF.clamp((1.0 - h / Math.max(coneRad, 1e-4)) * 0.5, 0.0, 1.0);

            const hasHit = coneOcclusion > this.params.occlusionSoft;
            const hardHit = coneOcclusion > this.params.occlusionHard;
            const fullHit = coneOcclusion > this.params.occlusionStop;

            const hitEntry = hasHit && !hasHitP;
            const hitExit = !hasHit && hasHitP;

            hasHitP = hasHit;
            hardHitP = hardHit;

            if (hasHit) {
                const normal = MathSDF.calcNormal2D(p, 'silhouette');
                const maskInfo = MathSDF.getVisibilityMask(coneOcclusion, normal);

                if (hitEntry) {
                    this.samples.push({
                        t_in: t,
                        t_out: t,
                        pos: { ...p },
                        coneRad,
                        occlusion: coneOcclusion,
                        maskInfo,
                        normal,
                        isHard: hardHit,
                        isFull: fullHit
                    });
                } else if (this.samples.length > 0) {
                    const latest = this.samples[this.samples.length - 1];
                    latest.t_out = t;
                    if (coneOcclusion > latest.occlusion) {
                        latest.occlusion = coneOcclusion;
                        latest.pos = { ...p };
                        latest.coneRad = coneRad;
                        latest.normal = normal;
                        latest.maskInfo = maskInfo;
                    }
                    if (hardHit) latest.isHard = true;
                    if (fullHit) latest.isFull = true;
                }
            }

            if (fullHit) {
                this.hasFullHit = true;
                actualEndDist = t;
                break;
            }

            const step = Math.max(h, this.params.coneRadStepMult * coneRad, 2.5);
            t += step;
        }

        this.actualEndDist = actualEndDist;

        // Accumulate bitwise visibility masks across captured samples
        let runningAccumMask = 0;
        this.samples.forEach((sample, idx) => {
            const sampleMask = MathSDF.getVisibilityMask(sample.occlusion, sample.normal).mask;
            const crtMask = (sampleMask & ~runningAccumMask) >>> 0;
            runningAccumMask = (runningAccumMask | crtMask) >>> 0;

            for (let b = 0; b < 32; b++) {
                if ((crtMask & (1 << b)) !== 0) {
                    this.bitOwners[b] = idx;
                }
            }

            sample.rawMask = sampleMask;
            sample.visibleMask = crtMask;
            sample.weight = MathSDF.bitCountOnes(crtMask) / 32.0;
        });

        this.accumulatedMask = runningAccumMask;

        // Tip telemetry
        const tipPos = MathSDF.add(this.rayOrigin, MathSDF.scale(dir, actualEndDist));
        const tipH = MathSDF.sceneSDF(tipPos, 'silhouette');
        const tipRad = actualEndDist * this.params.tanTheta * this.params.pixelMult;
        this.currentOcclusion = MathSDF.clamp((1.0 - tipH / Math.max(tipRad, 1e-4)) * 0.5, 0.0, 1.0);
        const tipNormal = MathSDF.calcNormal2D(tipPos, 'silhouette');
        this.currentMaskInfo = MathSDF.getVisibilityMask(this.currentOcclusion, tipNormal);
        this.tipDist = actualEndDist;
        this.tipH = tipH;
        this.tipRad = tipRad;
    }

    render() {
        const ctx = this.ctx;
        const w = this.canvas.width;
        const h = this.canvas.height;

        ctx.clearRect(0, 0, w, h);

        // 1. Grid
        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 1;
        for (let x = 0; x < w; x += 40) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
        for (let y = 0; y < h; y += 40) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }

        // 2. Pre-rendered exact smooth SDF geometry
        ctx.drawImage(this.geomCanvas, 0, 0);
        ctx.fillStyle = '#94a3b8';
        ctx.font = '11px sans-serif';
        ctx.fillText('Smooth Union SDF Geometry', 195, 360);

        // 3. Expanding Cone Frustum
        const dir = MathSDF.normalize(MathSDF.sub(this.rayTarget, this.rayOrigin));
        const perp = { x: -dir.y, y: dir.x };
        const endDist = this.actualEndDist || 12;

        const pTip = MathSDF.add(this.rayOrigin, MathSDF.scale(dir, endDist));
        const radTip = endDist * this.params.tanTheta * this.params.pixelMult;

        const leftTip = MathSDF.add(pTip, MathSDF.scale(perp, radTip));
        const rightTip = MathSDF.sub(pTip, MathSDF.scale(perp, radTip));

        const coneGrad = ctx.createLinearGradient(this.rayOrigin.x, this.rayOrigin.y, pTip.x, pTip.y);
        coneGrad.addColorStop(0, 'rgba(14, 165, 233, 0.06)');
        coneGrad.addColorStop(1, 'rgba(14, 165, 233, 0.25)');

        ctx.fillStyle = coneGrad;
        ctx.beginPath();
        ctx.moveTo(this.rayOrigin.x, this.rayOrigin.y);
        ctx.lineTo(leftTip.x, leftTip.y);
        ctx.lineTo(rightTip.x, rightTip.y);
        ctx.closePath();
        ctx.fill();

        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(this.rayOrigin.x, this.rayOrigin.y); ctx.lineTo(leftTip.x, leftTip.y);
        ctx.moveTo(this.rayOrigin.x, this.rayOrigin.y); ctx.lineTo(rightTip.x, rightTip.y);
        ctx.stroke();

        // Tip cone disk cap
        ctx.beginPath();
        ctx.arc(pTip.x, pTip.y, radTip, 0, Math.PI * 2);
        const tipColor = this.currentOcclusion > this.params.occlusionHard ? '#f43f5e' :
                         (this.currentOcclusion > this.params.occlusionSoft + 0.01 ? '#fbbf24' : '#38bdf8');
        ctx.strokeStyle = tipColor;
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = this.currentOcclusion > this.params.occlusionHard ? 'rgba(244, 63, 94, 0.22)' : 'rgba(56, 189, 248, 0.14)';
        ctx.fill();

        // Central axis + dashed continuation
        ctx.strokeStyle = '#0284c7';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(this.rayOrigin.x, this.rayOrigin.y);
        ctx.lineTo(pTip.x, pTip.y);
        ctx.stroke();
        ctx.setLineDash([]);

        // 4. Captured Sample Rings
        const sampleColors = ['#38bdf8', '#10b981', '#a855f7', '#fbbf24'];
        this.samples.forEach((sample, i) => {
            const sColor = sampleColors[i % sampleColors.length];
            ctx.beginPath();
            ctx.arc(sample.pos.x, sample.pos.y, sample.coneRad, 0, Math.PI * 2);
            ctx.strokeStyle = sample.isFull ? '#f43f5e' : (sample.isHard ? '#fb923c' : '#fbbf24');
            ctx.lineWidth = 2;
            ctx.stroke();

            const hitLabel = sample.isFull ? 'FULL STOP' : (sample.isHard ? 'HARD HIT' : 'SOFT HIT');
            ctx.fillStyle = sColor;
            ctx.font = 'bold 10px monospace';
            const ly = Math.max(24, sample.pos.y - sample.coneRad - 16);
            const lx = Math.min(w - 155, Math.max(12, sample.pos.x - 30));
            ctx.fillText(`S${i + 1} [${hitLabel}]`, lx, ly);
            ctx.fillText(`+${(sample.weight * 100).toFixed(1)}% bits`, lx, ly + 12);
        });

        // 5. Draggable Handles (Origin + Target)
        ctx.beginPath();
        ctx.arc(this.rayOrigin.x, this.rayOrigin.y, 7, 0, Math.PI * 2);
        ctx.fillStyle = '#06b6d4';
        ctx.fill();
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = '#f8fafc';
        ctx.font = 'bold 11px sans-serif';
        ctx.fillText('Cone Apex (ro)', Math.max(6, this.rayOrigin.x - 24), this.rayOrigin.y - 13);

        ctx.beginPath();
        ctx.arc(this.rayTarget.x, this.rayTarget.y, 6, 0, Math.PI * 2);
        ctx.fillStyle = '#a855f7';
        ctx.fill();
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.fillStyle = '#cbd5e1';
        ctx.font = '10px sans-serif';
        ctx.fillText('Target', this.rayTarget.x + 8, this.rayTarget.y + 4);

        // 6. Live Telemetry Bar (Top Left)
        ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(10, 10, 235, 62, 6);
        ctx.fill();
        ctx.stroke();

        ctx.font = '10px monospace';
        ctx.fillStyle = '#94a3b8';
        ctx.fillText(`t = ${this.tipDist.toFixed(0)}px | Rc = ${this.tipRad.toFixed(1)}px | d = ${this.tipH.toFixed(1)}px`, 18, 28);
        ctx.fillStyle = tipColor;
        ctx.fillText(`occlusion = (1 - d/Rc)/2 = ${this.currentOcclusion.toFixed(3)}`, 18, 44);
        ctx.fillStyle = '#10b981';
        ctx.fillText(`Captured Samples: ${this.samples.length}${this.hasFullHit ? ' (Full Hit)' : ''}`, 18, 60);

        // 7. Render 32-Bit Subpixel Bitmask companion inspector
        if (this.bitmaskCtx) {
            this.renderBitmaskWidget();
        }
    }

    renderBitmaskWidget() {
        const bctx = this.bitmaskCtx;
        const bw = this.bitmaskCanvas.width;
        const bh = this.bitmaskCanvas.height;

        bctx.clearRect(0, 0, bw, bh);
        bctx.fillStyle = '#0f172a';
        bctx.fillRect(0, 0, bw, bh);

        bctx.fillStyle = '#f8fafc';
        bctx.font = 'bold 11px sans-serif';
        bctx.fillText('32-Bit Visibility Mask (6×6)', 12, 20);
        bctx.fillStyle = '#94a3b8';
        bctx.font = '10px monospace';
        bctx.fillText('4+6+6+6+6+4 bit disk layout', 12, 35);

        // LSB-left to MSB-right matches getVisibilityMask separating half-plane
        const bitGrid = [
            [null, 28, 29, 30, 31, null],
            [22, 23, 24, 25, 26, 27],
            [16, 17, 18, 19, 20, 21],
            [10, 11, 12, 13, 14, 15],
            [4, 5, 6, 7, 8, 9],
            [null, 0, 1, 2, 3, null]
        ];

        const cellSize = 24;
        const gap = 3;
        const gridW = 6 * cellSize + 5 * gap;
        const startX = Math.floor((bw - gridW) / 2);
        const startY = 58;
        const centerX = startX + gridW / 2;
        const centerY = startY + gridW / 2;
        const diskRad = gridW / 2;

        const hasSamples = this.samples.length > 0;
        const activeMask = hasSamples ? this.accumulatedMask : (this.currentMaskInfo ? this.currentMaskInfo.mask : 0);
        const sampleColors = ['#38bdf8', '#10b981', '#a855f7', '#fbbf24'];

        // Draw circular cone footprint ring behind grid
        bctx.beginPath();
        bctx.arc(centerX, centerY, diskRad + 6, 0, Math.PI * 2);
        bctx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
        bctx.lineWidth = 1.5;
        bctx.stroke();

        for (let r = 0; r < 6; r++) {
            for (let c = 0; c < 6; c++) {
                const bitIndex = bitGrid[r][c];
                const px = startX + c * (cellSize + gap);
                const py = startY + r * (cellSize + gap);

                if (bitIndex === null) {
                    bctx.fillStyle = 'rgba(51, 65, 85, 0.2)';
                    bctx.fillRect(px, py, cellSize, cellSize);
                } else {
                    const isSet = (activeMask & (1 << bitIndex)) !== 0;
                    const ownerIdx = this.bitOwners[bitIndex];
                    const fillCol = (hasSamples && ownerIdx >= 0) ? sampleColors[ownerIdx % sampleColors.length] : '#38bdf8';

                    bctx.fillStyle = isSet ? fillCol : '#1e293b';
                    bctx.strokeStyle = isSet ? '#ffffff' : '#475569';
                    bctx.lineWidth = isSet ? 1.2 : 1;

                    bctx.beginPath();
                    bctx.roundRect(px, py, cellSize, cellSize, 3);
                    bctx.fill();
                    bctx.stroke();

                    bctx.fillStyle = isSet ? '#0f172a' : '#64748b';
                    bctx.font = 'bold 9px monospace';
                    bctx.fillText(isSet ? '1' : '0', px + 9, py + 15);
                }
            }
        }

        // Overlay separating half-plane boundary from most recent sample or tip
        const displaySample = hasSamples ? this.samples[this.samples.length - 1] : null;
        const overlayInfo = displaySample ? displaySample.maskInfo : this.currentMaskInfo;
        const overlayOcc = displaySample ? displaySample.occlusion : this.currentOcclusion;

        if (overlayInfo && overlayOcc > 0.005 && overlayOcc < 0.995) {
            const { norm2d, h: lineH } = overlayInfo;
            // Line equation: norm2d.x * X + norm2d.y * Y = lineH in [-1, 1]^2
            const tan2d = { x: -norm2d.y, y: norm2d.x };
            const pOnLine = { x: norm2d.x * lineH, y: norm2d.y * lineH };
            const p1 = { x: pOnLine.x - tan2d.x * 1.4, y: pOnLine.y - tan2d.y * 1.4 };
            const p2 = { x: pOnLine.x + tan2d.x * 1.4, y: pOnLine.y + tan2d.y * 1.4 };

            bctx.save();
            bctx.beginPath();
            bctx.arc(centerX, centerY, diskRad + 6, 0, Math.PI * 2);
            bctx.clip();

            bctx.strokeStyle = '#fbbf24';
            bctx.lineWidth = 2;
            bctx.beginPath();
            bctx.moveTo(centerX + p1.x * diskRad, centerY + p1.y * diskRad);
            bctx.lineTo(centerX + p2.x * diskRad, centerY + p2.y * diskRad);
            bctx.stroke();

            // Draw outward normal arrow from line center
            const cPt = { x: centerX + pOnLine.x * diskRad, y: centerY + pOnLine.y * diskRad };
            bctx.strokeStyle = '#fbbf24';
            bctx.beginPath();
            bctx.moveTo(cPt.x, cPt.y);
            bctx.lineTo(cPt.x + norm2d.x * 18, cPt.y + norm2d.y * 18);
            bctx.stroke();
            bctx.restore();
        }

        // Legend & Readout below grid
        const ly = startY + gridW + 26;
        const ones = MathSDF.bitCountOnes(activeMask);
        const ratio = (ones / 32.0 * 100).toFixed(1);
        const hexStr = '0x' + (activeMask >>> 0).toString(16).toUpperCase().padStart(8, '0');

        bctx.fillStyle = '#94a3b8';
        bctx.font = '10px monospace';
        bctx.fillText(`Mask uint32: ${hexStr}`, 12, ly);

        bctx.fillStyle = '#38bdf8';
        bctx.font = 'bold 12px monospace';
        bctx.fillText(`bitCount: ${ones} / 32 bits`, 12, ly + 22);

        bctx.fillStyle = '#10b981';
        bctx.font = 'bold 12px monospace';
        bctx.fillText(`Pixel Coverage: ${ratio}%`, 12, ly + 42);

        // Background + Occlusion progress bar
        const bgPct = Math.max(0, 100 - parseFloat(ratio)).toFixed(1);
        bctx.fillStyle = '#cbd5e1';
        bctx.font = '10px monospace';
        bctx.fillText(`Remaining Sky BG: ${bgPct}%`, 12, ly + 62);

        bctx.fillStyle = '#1e293b';
        bctx.fillRect(12, ly + 72, bw - 24, 14);
        bctx.fillStyle = '#38bdf8';
        bctx.fillRect(12, ly + 72, (bw - 24) * (ones / 32.0), 14);

        bctx.fillStyle = '#fbbf24';
        bctx.font = '10px sans-serif';
        bctx.fillText('Gold line = projected surface edge', 12, ly + 104);
    }
}

// --- FILE: simulation/js/animation_ser.js ---
/**
 * animation_ser.js
 * Stage 4: Subpixel Edge Reconstruction (SER) & Analytical Two-Plane Intersection
 */


class SERAnimation {
    constructor(canvas, options = {}) {
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
        this.isPlaying = true;
        this.animTime = 0;

        // SER Parameters matching cpp/shaders/ctss.frag
        this.params = {
            coneMultCos: 2.0,            // SER_CONE_MULT_COS (Macro normal scale)
            cosSimMax: 0.999,            // SER_COSSIM_THRESHOLD_MAX
            curvatureThreshold: 0.00001, // SER_CURVATURE_THRESHOLD
            coneMult: 1.0,               // SER_CONE_MULT (Search distance)
            creaseAngleDeg: 55,          // Interactive angle of sharp corner
            coneRadius: 38,              // Subpixel cone footprint radius in pixels
            showNormals: true,
            showTwoPlanes: true,
            showMathOverlay: true
        };

        this.apex = { x: 265, y: 155 };
        this.samplePos = { x: 245, y: 170 };
        this.isDraggingSample = false;

        this.setupEvents();
    }

    setParam(key, val) {
        if (this.params[key] !== undefined) {
            this.params[key] = val;
        }
    }

    setupEvents() {
        const getPos = (e) => {
            const rect = this.canvas.getBoundingClientRect();
            const scaleX = this.canvas.width / rect.width;
            const scaleY = this.canvas.height / rect.height;
            return {
                x: (e.clientX - rect.left) * scaleX,
                y: (e.clientY - rect.top) * scaleY
            };
        };

        this.canvas.addEventListener('mousedown', (e) => {
            const p = getPos(e);
            if (Math.hypot(p.x - this.samplePos.x, p.y - this.samplePos.y) < 22) {
                this.isDraggingSample = true;
            } else if (p.x < this.canvas.width - 280) {
                this.samplePos = {
                    x: MathSDF.clamp(p.x, this.apex.x - 85, this.apex.x + 85),
                    y: MathSDF.clamp(p.y, this.apex.y - 25, this.apex.y + 85)
                };
                this.isDraggingSample = true;
            }
        });

        window.addEventListener('mousemove', (e) => {
            if (!this.isDraggingSample) return;
            const p = getPos(e);
            this.samplePos = {
                x: MathSDF.clamp(p.x, this.apex.x - 85, this.apex.x + 85),
                y: MathSDF.clamp(p.y, this.apex.y - 25, this.apex.y + 85)
            };
        });

        window.addEventListener('mouseup', () => {
            this.isDraggingSample = false;
        });
    }

    update(dt) {
        if (this.isPlaying) {
            this.animTime += dt * 0.001;
        }
    }

    render() {
        const ctx = this.ctx;
        const w = this.canvas.width;
        const h = this.canvas.height;

        ctx.clearRect(0, 0, w, h);

        // 1. Grid
        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 1;
        for (let x = 0; x < w; x += 40) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
        for (let y = 0; y < h; y += 40) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }

        const angleRad = (this.params.creaseAngleDeg * Math.PI) / 180;
        const customParams = { apex: this.apex, angle: angleRad };

        // 2. Sharp Crease Geometry (Left emerald facet, Right purple facet)
        this.drawCreaseGeometry(ctx, angleRad);

        // 3. Subpixel Cone Footprint
        const rCone = this.params.coneRadius;
        ctx.beginPath();
        ctx.arc(this.samplePos.x, this.samplePos.y, rCone, 0, Math.PI * 2);
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2;
        ctx.setLineDash([4, 4]);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = 'rgba(56, 189, 248, 0.08)';
        ctx.fill();

        ctx.fillStyle = '#38bdf8';
        ctx.font = '11px monospace';
        ctx.fillText(`Subpixel Cone Footprint (Rc = ${rCone}px)`, Math.max(10, this.samplePos.x - rCone - 20), this.samplePos.y - rCone - 10);

        // 4. Dual-Scale Normals & Discrete Laplacian Curvature
        const hMicro = 1.0;
        const hMacro = this.params.coneMultCos * rCone;
        const { nPrimary, nLarge, curvature, cosSim } = MathSDF.calcNormalAndCurvature2D(
            this.samplePos, 'crease', hMicro, hMacro, customParams
        );

        const diff = MathSDF.sub(nLarge, nPrimary);
        const diffLen = MathSDF.length(diff);
        const hasSecondaryEdge = (cosSim < this.params.cosSimMax) &&
                                 (Math.abs(curvature) > this.params.curvatureThreshold) &&
                                 (diffLen > 1e-4);

        // 5. Draw Dual-Scale Normals
        if (this.params.showNormals) {
            this.drawVector(ctx, this.samplePos, nPrimary, 46, '#10b981', 'nPrimary (Micro)');
            this.drawVector(ctx, this.samplePos, nLarge, 62, '#f59e0b', 'nLarge (Macro)');
        }

        // 6. Search Direction & Analytical Two-Plane Intersection
        let visibilityPrimary = 1.0;
        let xi = 0;

        if (hasSecondaryEdge) {
            const normDiff = MathSDF.scale(diff, 1.0 / diffLen);
            const signCurv = Math.sign(curvature) || 1.0;
            const searchDir = MathSDF.scale(normDiff, signCurv);

            const searchDist = this.params.coneMult * rCone;
            const resolvedPos = MathSDF.add(this.samplePos, MathSDF.scale(searchDir, searchDist));
            const nSecondary = MathSDF.calcNormal2D(resolvedPos, 'crease', hMicro, customParams);

            this.drawVector(ctx, this.samplePos, searchDir, searchDist, '#ec4899', 'searchDir');

            ctx.beginPath();
            ctx.arc(resolvedPos.x, resolvedPos.y, 5, 0, Math.PI * 2);
            ctx.fillStyle = '#ec4899';
            ctx.fill();
            this.drawVector(ctx, resolvedPos, nSecondary, 46, '#a855f7', 'nSecondary');

            // Analytical 2-plane intersection in (searchDir, -rd) coordinates
            const h1 = MathSDF.sceneSDF(this.samplePos, 'crease', customParams);
            const h2 = MathSDF.sceneSDF(resolvedPos, 'crease', customParams);

            const n1sd = MathSDF.dot(searchDir, nPrimary);
            const n2sd = MathSDF.dot(searchDir, nSecondary);
            const n1p = MathSDF.normalize({ x: n1sd, y: Math.sqrt(Math.max(1e-5, 1 - n1sd * n1sd)) });
            const n2p = MathSDF.normalize({ x: n2sd, y: Math.sqrt(Math.max(1e-5, 1 - n2sd * n2sd)) });

            const a1 = -n1p.x / (n1p.y || 1e-4);
            const a2 = -n2p.x / (n2p.y || 1e-4);
            const p1 = MathSDF.scale(n1p, -h1);
            const p2 = MathSDF.sub({ x: searchDist, y: 0 }, MathSDF.scale(n2p, h2));

            const b1 = p1.y - a1 * p1.x;
            const b2 = p2.y - a2 * p2.x;

            if (Math.abs(a2 - a1) > 1e-5) {
                xi = (b1 - b2) / (a2 - a1);
                visibilityPrimary = MathSDF.clamp((xi / rCone + 1.0) * 0.5, 0.0, 1.0);
            }

            if (this.params.showTwoPlanes) {
                this.drawTangentPlane(ctx, this.samplePos, nPrimary, rCone * 1.3, '#10b981');
                this.drawTangentPlane(ctx, resolvedPos, nSecondary, rCone * 1.3, '#a855f7');

                const intPoint = MathSDF.add(this.samplePos, MathSDF.scale(searchDir, xi));
                ctx.beginPath();
                ctx.arc(intPoint.x, intPoint.y, 6, 0, Math.PI * 2);
                ctx.fillStyle = '#fbbf24';
                ctx.fill();
                ctx.strokeStyle = '#000';
                ctx.lineWidth = 1.5;
                ctx.stroke();

                ctx.fillStyle = '#fbbf24';
                ctx.font = 'bold 11px monospace';
                ctx.fillText(`Crease xi = ${xi.toFixed(1)}px`, intPoint.x + 8, intPoint.y - 8);
            }
        }

        // Primary sample handle
        ctx.beginPath();
        ctx.arc(this.samplePos.x, this.samplePos.y, 6.5, 0, Math.PI * 2);
        ctx.fillStyle = '#38bdf8';
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.stroke();

        // 7. Analytical Dashboard Inset
        if (this.params.showMathOverlay) {
            this.drawMathDashboard(ctx, w, h, hasSecondaryEdge, cosSim, curvature, visibilityPrimary, xi);
        }
    }

    drawCreaseGeometry(ctx, angleRad) {
        const apex = this.apex;
        const length = 215;

        const leftEnd = {
            x: apex.x - length * Math.sin(angleRad),
            y: apex.y + length * Math.cos(angleRad)
        };
        const rightEnd = {
            x: apex.x + length * Math.sin(angleRad),
            y: apex.y + length * Math.cos(angleRad)
        };
        const midBottom = { x: apex.x, y: leftEnd.y };

        // Left half shaded emerald-slate, Right half shaded purple-slate
        ctx.fillStyle = 'rgba(16, 185, 129, 0.18)';
        ctx.beginPath();
        ctx.moveTo(apex.x, apex.y);
        ctx.lineTo(leftEnd.x, leftEnd.y);
        ctx.lineTo(midBottom.x, midBottom.y);
        ctx.closePath();
        ctx.fill();

        ctx.fillStyle = 'rgba(168, 85, 247, 0.18)';
        ctx.beginPath();
        ctx.moveTo(apex.x, apex.y);
        ctx.lineTo(midBottom.x, midBottom.y);
        ctx.lineTo(rightEnd.x, rightEnd.y);
        ctx.closePath();
        ctx.fill();

        // Crease dividing seam line
        ctx.strokeStyle = 'rgba(244, 63, 94, 0.35)';
        ctx.setLineDash([4, 4]);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(apex.x, apex.y);
        ctx.lineTo(midBottom.x, midBottom.y);
        ctx.stroke();
        ctx.setLineDash([]);

        // Silhouette edges
        ctx.strokeStyle = '#10b981';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(leftEnd.x, leftEnd.y);
        ctx.lineTo(apex.x, apex.y);
        ctx.stroke();

        ctx.strokeStyle = '#a855f7';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(apex.x, apex.y);
        ctx.lineTo(rightEnd.x, rightEnd.y);
        ctx.stroke();

        // Apex point
        ctx.beginPath();
        ctx.arc(apex.x, apex.y, 5.5, 0, Math.PI * 2);
        ctx.fillStyle = '#f43f5e';
        ctx.fill();

        ctx.fillStyle = '#f8fafc';
        ctx.font = 'bold 12px sans-serif';
        ctx.fillText('Sharp Crease Apex (2 Intersecting Planes)', apex.x - 115, apex.y - 16);
    }

    drawVector(ctx, origin, dir, length, color, label) {
        const dest = MathSDF.add(origin, MathSDF.scale(dir, length));
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(origin.x, origin.y);
        ctx.lineTo(dest.x, dest.y);
        ctx.stroke();

        const headLen = 7;
        const angle = Math.atan2(dest.y - origin.y, dest.x - origin.x);
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(dest.x, dest.y);
        ctx.lineTo(dest.x - headLen * Math.cos(angle - Math.PI / 6), dest.y - headLen * Math.sin(angle - Math.PI / 6));
        ctx.lineTo(dest.x - headLen * Math.cos(angle + Math.PI / 6), dest.y - headLen * Math.sin(angle + Math.PI / 6));
        ctx.closePath();
        ctx.fill();

        ctx.fillStyle = color;
        ctx.font = '10px monospace';
        ctx.fillText(label, dest.x + 6, dest.y + 4);
    }

    drawTangentPlane(ctx, point, normal, length, color) {
        const tangent = { x: -normal.y, y: normal.x };
        const pA = MathSDF.add(point, MathSDF.scale(tangent, -length));
        const pB = MathSDF.add(point, MathSDF.scale(tangent, length));

        ctx.strokeStyle = color;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(pA.x, pA.y);
        ctx.lineTo(pB.x, pB.y);
        ctx.stroke();
        ctx.setLineDash([]);
    }

    drawMathDashboard(ctx, w, h, hasEdge, cosSim, curvature, visPrimary, xi) {
        const dw = 268;
        const dh = 236;
        const dx = w - dw - 14;
        const dy = 14;

        ctx.fillStyle = 'rgba(15, 23, 42, 0.94)';
        ctx.strokeStyle = hasEdge ? '#10b981' : '#64748b';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.roundRect(dx, dy, dw, dh, 8);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#f8fafc';
        ctx.font = 'bold 12px sans-serif';
        ctx.fillText('SER Analytical Edge Resolver', dx + 12, dy + 22);

        ctx.font = '11px monospace';
        ctx.fillStyle = '#94a3b8';
        ctx.fillText(`dot(n1, nLarge): ${cosSim.toFixed(4)}`, dx + 12, dy + 44);
        ctx.fillText(`Laplacian κ:     ${curvature.toFixed(5)}`, dx + 12, dy + 60);

        ctx.fillStyle = hasEdge ? '#10b981' : '#f43f5e';
        const status = hasEdge ? '✓ CREASE DETECTED (Run SER)' : '✗ SMOOTH / FLAT (Skip SER)';
        ctx.fillText(status, dx + 12, dy + 82);

        if (hasEdge) {
            ctx.fillStyle = '#38bdf8';
            ctx.fillText(`2-Plane Intersect ξ: ${xi.toFixed(2)} px`, dx + 12, dy + 106);

            const pctLeft = (visPrimary * 100).toFixed(1);
            const pctRight = ((1.0 - visPrimary) * 100).toFixed(1);
            ctx.fillStyle = '#10b981';
            ctx.fillText(`Primary Facet:   ${pctLeft}%`, dx + 12, dy + 126);
            ctx.fillStyle = '#a855f7';
            ctx.fillText(`Secondary Facet: ${pctRight}%`, dx + 12, dy + 142);

            // Split coverage bar
            ctx.fillStyle = '#1e293b';
            ctx.fillRect(dx + 12, dy + 152, dw - 24, 12);
            ctx.fillStyle = '#10b981';
            ctx.fillRect(dx + 12, dy + 152, (dw - 24) * visPrimary, 12);
            ctx.fillStyle = '#a855f7';
            ctx.fillRect(dx + 12 + (dw - 24) * visPrimary, dy + 152, (dw - 24) * (1.0 - visPrimary), 12);

            // Resulting Pixel Swatch: Without SER vs With SER
            const sy = dy + 178;
            ctx.fillStyle = '#94a3b8';
            ctx.font = '10px sans-serif';
            ctx.fillText('No SER (Binary):', dx + 12, sy + 16);
            ctx.fillStyle = '#10b981';
            ctx.fillRect(dx + 102, sy + 2, 22, 22);
            ctx.strokeStyle = '#475569';
            ctx.strokeRect(dx + 102, sy + 2, 22, 22);

            ctx.fillStyle = '#f8fafc';
            ctx.fillText('With SER:', dx + 138, sy + 16);
            const br = Math.round(16 * visPrimary + 168 * (1 - visPrimary));
            const bg = Math.round(185 * visPrimary + 85 * (1 - visPrimary));
            const bb = Math.round(129 * visPrimary + 247 * (1 - visPrimary));
            ctx.fillStyle = `rgb(${br}, ${bg}, ${bb})`;
            ctx.fillRect(dx + 195, sy + 2, 22, 22);
            ctx.strokeStyle = '#ffffff';
            ctx.strokeRect(dx + 195, sy + 2, 22, 22);
        } else {
            ctx.fillStyle = '#64748b';
            ctx.fillText('Micro & macro normals agree.', dx + 12, dy + 112);
            ctx.fillText('Single planar surface assumed;', dx + 12, dy + 128);
            ctx.fillText('no analytical split needed.', dx + 12, dy + 144);
        }
    }
}

// --- FILE: simulation/js/animation_transparency.js ---
/**
 * animation_transparency.js
 * Stage 5: Order-Independent Transparency via K-Bitmasks (TVCG 2023 Sec. VI)
 * Matches multi-layer querySDF ray continuation & k_masks[8] accumulation in cpp/shaders/ctss.frag
 */


class TransparencyAnimation {
    constructor(canvas, kMaskCanvas, options = {}) {
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
        this.kMaskCanvas = kMaskCanvas;
        this.kMaskCtx = kMaskCanvas ? kMaskCanvas.getContext('2d') : null;

        this.isPlaying = true;
        this.progress = 0.85; // Start mostly complete so users immediately see all layers, or animate
        this.speed = 0.20;

        this.params = {
            K: 4,              // Number of 32-bit visibility layers (2..8)
            alpha1: 0.50,      // ID 102 Amber
            alpha2: 0.45,      // ID 101 Cyan
            alpha3: 0.40,      // ID 103 Magenta
            showL1: true,
            showL2: true,
            showL3: true,
            tanTheta: 0.045,
            occlusionSoft: 0.0,
            occlusionHard: 0.49,
            occlusionStop: 0.99
        };

        // Ray handles (480x420 canvas)
        this.rayOrigin = { x: 38, y: 205 };
        this.rayTarget = { x: 448, y: 182 };

        // Layer geometry definitions
        this.layers = {
            L1: { id: 102, name: 'Amber L1', center: { x: 155, y: 205 }, size: { x: 15, y: 82 }, radius: 5, rgb: [245, 158, 11], hex: '#f59e0b' },
            L2: { id: 101, name: 'Cyan L2',  center: { x: 245, y: 184 }, radius: 46, rgb: [6, 182, 212], hex: '#06b6d4' },
            L3: { id: 103, name: 'Magenta L3', center: { x: 332, y: 210 }, size: { x: 15, y: 80 }, radius: 5, rgb: [236, 72, 153], hex: '#ec4899' },
            OPAQUE: { id: 15, name: 'Opaque', center: { x: 422, y: 222 }, radius: 44, rgb: [239, 68, 68], hex: '#ef4444' },
            SKY: { id: 0, name: 'Sky BG', rgb: [18, 28, 52], hex: '#1e293b' }
        };

        this.samples = [];
        this.kMasks = new Array(8).fill(0);
        this.kOwners = Array.from({ length: 8 }, () => new Int16Array(32).fill(0));
        this.layerSummary = {};
        this.bgWeight = 1.0;
        this.finalColor = [18, 28, 52];
        this.jumps = [];

        this.setupEvents();
    }

    setParam(key, val) {
        if (this.params[key] !== undefined) {
            this.params[key] = val;
        }
    }

    setupEvents() {
        const getPos = (e) => {
            const rect = this.canvas.getBoundingClientRect();
            const scaleX = this.canvas.width / rect.width;
            const scaleY = this.canvas.height / rect.height;
            return {
                x: (e.clientX - rect.left) * scaleX,
                y: (e.clientY - rect.top) * scaleY
            };
        };

        let dragging = null;
        this.canvas.addEventListener('mousedown', (e) => {
            const p = getPos(e);
            if (Math.hypot(p.x - this.rayOrigin.x, p.y - this.rayOrigin.y) < 18) {
                dragging = 'origin';
            } else if (Math.hypot(p.x - this.rayTarget.x, p.y - this.rayTarget.y) < 18) {
                dragging = 'target';
            }
        });

        window.addEventListener('mousemove', (e) => {
            if (!dragging) return;
            const p = getPos(e);
            if (dragging === 'origin') {
                this.rayOrigin = { x: MathSDF.clamp(p.x, 18, 100), y: MathSDF.clamp(p.y, 40, 380) };
            } else if (dragging === 'target') {
                this.rayTarget = { x: MathSDF.clamp(p.x, 260, 465), y: MathSDF.clamp(p.y, 40, 380) };
            }
        });

        window.addEventListener('mouseup', () => { dragging = null; });
    }

    querySDF(p, hitL1, hitL2, hitL3) {
        // Opaque backdrop sphere
        let bestD = MathSDF.sdCircle(p, this.layers.OPAQUE.center, this.layers.OPAQUE.radius);
        let bestId = 15;

        if (!hitL1 && this.params.showL1) {
            const d1 = MathSDF.sdBox(p, this.layers.L1.center, this.layers.L1.size, this.layers.L1.radius);
            if (d1 < bestD) { bestD = d1; bestId = 102; }
        }
        if (!hitL2 && this.params.showL2) {
            const d2 = MathSDF.sdCircle(p, this.layers.L2.center, this.layers.L2.radius);
            if (d2 < bestD) { bestD = d2; bestId = 101; }
        }
        if (!hitL3 && this.params.showL3) {
            const d3 = MathSDF.sdBox(p, this.layers.L3.center, this.layers.L3.size, this.layers.L3.radius);
            if (d3 < bestD) { bestD = d3; bestId = 103; }
        }
        return { d: bestD, id: bestId };
    }

    calcNormalForId(p, hitL1, hitL2, hitL3) {
        const h = 1.0;
        const dx = this.querySDF({ x: p.x + h, y: p.y }, hitL1, hitL2, hitL3).d -
                   this.querySDF({ x: p.x - h, y: p.y }, hitL1, hitL2, hitL3).d;
        const dy = this.querySDF({ x: p.x, y: p.y + h }, hitL1, hitL2, hitL3).d -
                   this.querySDF({ x: p.x, y: p.y - h }, hitL1, hitL2, hitL3).d;
        return MathSDF.normalize({ x: dx, y: dy });
    }

    getLayerMeta(id) {
        if (id === 102) return { ...this.layers.L1, alpha: this.params.alpha1 };
        if (id === 101) return { ...this.layers.L2, alpha: this.params.alpha2 };
        if (id === 103) return { ...this.layers.L3, alpha: this.params.alpha3 };
        return { ...this.layers.OPAQUE, alpha: 1.0 };
    }

    update(dt) {
        if (this.isPlaying) {
            this.progress += (dt / 1000) * this.speed;
            if (this.progress > 1.0) this.progress = 0.0;
        }
        this.simulateTransparencyTrace();
    }

    simulateTransparencyTrace() {
        this.samples = [];
        this.jumps = [];
        const K = MathSDF.clamp(Math.round(this.params.K), 2, 8);
        this.kMasks.fill(0);
        for (let k = 0; k < 8; k++) this.kOwners[k].fill(0);

        const dir = MathSDF.normalize(MathSDF.sub(this.rayTarget, this.rayOrigin));
        const maxDist = 440;
        const currentDist = Math.max(12, this.progress * maxDist);

        let t = 12;
        let hitL1 = false, hitL2 = false, hitL3 = false;
        let hasHitP = false;
        let hasFullOpaque = false;
        let endDist = currentDist;

        for (let stepIdx = 0; stepIdx < 160 && t < currentDist && this.samples.length < 8; stepIdx++) {
            const p = MathSDF.add(this.rayOrigin, MathSDF.scale(dir, t));
            const res = this.querySDF(p, hitL1, hitL2, hitL3);
            const coneRad = t * this.params.tanTheta;
            const occ = MathSDF.clamp((1.0 - res.d / Math.max(coneRad, 1e-4)) * 0.5, 0.0, 1.0);

            const hasHit = occ > this.params.occlusionSoft;
            const fullHit = occ > this.params.occlusionStop;
            const hitEntry = hasHit && !hasHitP;
            const hitExit = !hasHit && hasHitP;

            hasHitP = hasHit;

            if (hasHit) {
                const n = this.calcNormalForId(p, hitL1, hitL2, hitL3);
                if (hitEntry) {
                    this.samples.push({
                        pos: { ...p },
                        t,
                        coneRad,
                        id: res.id,
                        occlusion: occ,
                        normal: n,
                        isTransparent: res.id >= 100
                    });
                } else if (this.samples.length > 0) {
                    const latest = this.samples[this.samples.length - 1];
                    if (occ > latest.occlusion) {
                        latest.occlusion = occ;
                        latest.pos = { ...p };
                        latest.t = t;
                        latest.coneRad = coneRad;
                        latest.normal = n;
                        latest.id = res.id;
                        latest.isTransparent = res.id >= 100;
                    }
                }
            }

            if (fullHit) {
                if (res.id === 102 && !hitL1) {
                    hitL1 = true;
                    hasHitP = false;
                    const jumpStep = Math.max(coneRad * 1.0, 22.0);
                    this.jumps.push({ fromT: t, toT: t + jumpStep, label: 'Skip L1' });
                    t += jumpStep;
                    continue;
                } else if (res.id === 101 && !hitL2) {
                    hitL2 = true;
                    hasHitP = false;
                    const jumpStep = Math.max(coneRad * 1.0, 22.0);
                    this.jumps.push({ fromT: t, toT: t + jumpStep, label: 'Skip L2' });
                    t += jumpStep;
                    continue;
                } else if (res.id === 103 && !hitL3) {
                    hitL3 = true;
                    hasHitP = false;
                    const jumpStep = Math.max(coneRad * 1.0, 22.0);
                    this.jumps.push({ fromT: t, toT: t + jumpStep, label: 'Skip L3' });
                    t += jumpStep;
                    continue;
                } else {
                    // Opaque full hit stops the cone completely
                    hasFullOpaque = true;
                    endDist = t;
                    break;
                }
            }

            const step = Math.max(res.d, 0.5 * coneRad, 2.5);
            t += step;
        }

        this.actualEndDist = endDist;
        this.hasFullOpaque = hasFullOpaque;

        // Accumulate K-bitmasks across all captured samples
        this.layerSummary = {
            102: { weight: 0, L: 0, addedBits: 0, meta: this.getLayerMeta(102) },
            101: { weight: 0, L: 0, addedBits: 0, meta: this.getLayerMeta(101) },
            103: { weight: 0, L: 0, addedBits: 0, meta: this.getLayerMeta(103) },
            15:  { weight: 0, L: 0, addedBits: 0, meta: this.getLayerMeta(15) }
        };

        let colorR = 0, colorG = 0, colorB = 0;
        let weightTotal = 0;

        this.samples.forEach((smp) => {
            const meta = this.getLayerMeta(smp.id);
            const geomMask = MathSDF.getVisibilityMask(smp.occlusion, smp.normal).mask;
            const alloc = MathSDF.accumulateKBitmasks(this.kMasks, this.kOwners, geomMask, meta.alpha, K, smp.id);

            smp.geomMask = geomMask;
            smp.L = alloc.L;
            smp.addedBits = alloc.addedBits;
            smp.weight = alloc.weight;

            if (this.layerSummary[smp.id]) {
                this.layerSummary[smp.id].weight += alloc.weight;
                this.layerSummary[smp.id].L = alloc.L;
                this.layerSummary[smp.id].addedBits += alloc.addedBits;
            }

            colorR += alloc.weight * meta.rgb[0];
            colorG += alloc.weight * meta.rgb[1];
            colorB += alloc.weight * meta.rgb[2];
            weightTotal += alloc.weight;
        });

        let totalOccupied = 0;
        for (let k = 0; k < K; k++) {
            totalOccupied += MathSDF.bitCountOnes(this.kMasks[k]);
        }
        this.bgWeight = hasFullOpaque ? 0.0 : Math.max(0.0, 1.0 - totalOccupied / (K * 32));
        if (!hasFullOpaque && this.bgWeight > 0) {
            colorR += this.bgWeight * this.layers.SKY.rgb[0];
            colorG += this.bgWeight * this.layers.SKY.rgb[1];
            colorB += this.bgWeight * this.layers.SKY.rgb[2];
            weightTotal += this.bgWeight;
        }

        const norm = Math.max(0.01, weightTotal);
        this.finalColor = [
            Math.round(colorR / norm),
            Math.round(colorG / norm),
            Math.round(colorB / norm)
        ];
    }

    render() {
        const ctx = this.ctx;
        const w = this.canvas.width;
        const h = this.canvas.height;
        ctx.clearRect(0, 0, w, h);

        // 1. Grid
        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 1;
        for (let x = 0; x < w; x += 40) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
        for (let y = 0; y < h; y += 40) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }

        // 2. Draw Transparent & Opaque Scene Geometry
        this.drawSceneLayers(ctx);

        // 3. Draw Cone Frustum
        const dir = MathSDF.normalize(MathSDF.sub(this.rayTarget, this.rayOrigin));
        const perp = { x: -dir.y, y: dir.x };
        const endDist = this.actualEndDist || 12;
        const pTip = MathSDF.add(this.rayOrigin, MathSDF.scale(dir, endDist));
        const radTip = endDist * this.params.tanTheta;

        const leftTip = MathSDF.add(pTip, MathSDF.scale(perp, radTip));
        const rightTip = MathSDF.sub(pTip, MathSDF.scale(perp, radTip));

        ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
        ctx.beginPath();
        ctx.moveTo(this.rayOrigin.x, this.rayOrigin.y);
        ctx.lineTo(leftTip.x, leftTip.y);
        ctx.lineTo(rightTip.x, rightTip.y);
        ctx.closePath();
        ctx.fill();

        ctx.strokeStyle = 'rgba(56, 189, 248, 0.7)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(this.rayOrigin.x, this.rayOrigin.y); ctx.lineTo(leftTip.x, leftTip.y);
        ctx.moveTo(this.rayOrigin.x, this.rayOrigin.y); ctx.lineTo(rightTip.x, rightTip.y);
        ctx.stroke();

        // Central axis
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(this.rayOrigin.x, this.rayOrigin.y);
        ctx.lineTo(pTip.x, pTip.y);
        ctx.stroke();
        ctx.setLineDash([]);

        // 4. Draw Ray Continuation Jumps
        this.jumps.forEach((jmp) => {
            const pA = MathSDF.add(this.rayOrigin, MathSDF.scale(dir, jmp.fromT));
            const pB = MathSDF.add(this.rayOrigin, MathSDF.scale(dir, jmp.toT));
            ctx.strokeStyle = '#fbbf24';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(pA.x, pA.y - 12);
            ctx.quadraticCurveTo((pA.x + pB.x) / 2, pA.y - 26, pB.x, pB.y - 12);
            ctx.stroke();
        });

        // 5. Captured Samples along the ray
        this.samples.forEach((smp, i) => {
            const meta = this.getLayerMeta(smp.id);
            ctx.beginPath();
            ctx.arc(smp.pos.x, smp.pos.y, Math.max(4, smp.coneRad), 0, Math.PI * 2);
            ctx.strokeStyle = meta.hex;
            ctx.lineWidth = 2;
            ctx.stroke();

            ctx.fillStyle = meta.hex;
            ctx.font = 'bold 10px monospace';
            const ty = (i % 2 === 0) ? smp.pos.y - smp.coneRad - 18 : smp.pos.y + smp.coneRad + 16;
            ctx.fillText(`${meta.name}`, smp.pos.x - 18, ty);
            ctx.fillText(`L=${smp.L}/${this.params.K}`, smp.pos.x - 18, ty + 11);
        });

        // 6. Origin & Target Handles
        ctx.beginPath();
        ctx.arc(this.rayOrigin.x, this.rayOrigin.y, 7, 0, Math.PI * 2);
        ctx.fillStyle = '#06b6d4';
        ctx.fill();
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = '#f8fafc';
        ctx.font = 'bold 11px sans-serif';
        ctx.fillText('ro', this.rayOrigin.x - 6, this.rayOrigin.y - 12);

        ctx.beginPath();
        ctx.arc(this.rayTarget.x, this.rayTarget.y, 6, 0, Math.PI * 2);
        ctx.fillStyle = '#a855f7';
        ctx.fill();
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.fillStyle = '#cbd5e1';
        ctx.font = '10px sans-serif';
        ctx.fillText('Aim', this.rayTarget.x - 8, this.rayTarget.y - 12);

        // 7. Top Status Banner
        ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(10, 10, w - 20, 46, 6);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#f8fafc';
        ctx.font = 'bold 11px sans-serif';
        ctx.fillText('Multi-Layer Ray Continuation (querySDF skips hit transparent layers instead of stopping)', 20, 29);
        ctx.fillStyle = '#94a3b8';
        ctx.font = '10px monospace';
        ctx.fillText(`Captured Layers: ${this.samples.length} | Continuation Jumps: ${this.jumps.length} | Ray Stop: ${this.hasFullOpaque ? 'Opaque Solid' : 'Sky/End'}`, 20, 46);

        if (this.kMaskCtx) {
            this.renderKBitmasksInspector();
        }
    }

    drawSceneLayers(ctx) {
        // Layer 1: Amber slab (ID 102)
        if (this.params.showL1) {
            const l1 = this.layers.L1;
            ctx.fillStyle = `rgba(245, 158, 11, ${0.18 + this.params.alpha1 * 0.52})`;
            ctx.strokeStyle = l1.hex;
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.roundRect(l1.center.x - l1.size.x, l1.center.y - l1.size.y, l1.size.x * 2, l1.size.y * 2, l1.radius);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = '#fbbf24';
            ctx.font = 'bold 10px monospace';
            ctx.fillText(`L1 Amber`, l1.center.x - 24, l1.center.y + l1.size.y + 16);
            ctx.fillText(`α=${this.params.alpha1.toFixed(2)}`, l1.center.x - 20, l1.center.y + l1.size.y + 28);
        }

        // Layer 2: Cyan sphere (ID 101)
        if (this.params.showL2) {
            const l2 = this.layers.L2;
            ctx.fillStyle = `rgba(6, 182, 212, ${0.18 + this.params.alpha2 * 0.52})`;
            ctx.strokeStyle = l2.hex;
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(l2.center.x, l2.center.y, l2.radius, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = '#38bdf8';
            ctx.font = 'bold 10px monospace';
            ctx.fillText(`L2 Cyan`, l2.center.x - 22, l2.center.y - l2.radius - 18);
            ctx.fillText(`α=${this.params.alpha2.toFixed(2)}`, l2.center.x - 20, l2.center.y - l2.radius - 6);
        }

        // Layer 3: Magenta slab (ID 103)
        if (this.params.showL3) {
            const l3 = this.layers.L3;
            ctx.fillStyle = `rgba(236, 72, 153, ${0.18 + this.params.alpha3 * 0.52})`;
            ctx.strokeStyle = l3.hex;
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.roundRect(l3.center.x - l3.size.x, l3.center.y - l3.size.y, l3.size.x * 2, l3.size.y * 2, l3.radius);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = '#f472b6';
            ctx.font = 'bold 10px monospace';
            ctx.fillText(`L3 Magenta`, l3.center.x - 28, l3.center.y + l3.size.y + 16);
            ctx.fillText(`α=${this.params.alpha3.toFixed(2)}`, l3.center.x - 20, l3.center.y + l3.size.y + 28);
        }

        // Opaque Backdrop Sphere (ID 15)
        const op = this.layers.OPAQUE;
        ctx.fillStyle = 'rgba(239, 68, 68, 0.85)';
        ctx.strokeStyle = '#fca5a5';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.arc(op.center.x, op.center.y, op.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#fca5a5';
        ctx.font = 'bold 10px monospace';
        ctx.fillText('Opaque', op.center.x - 20, op.center.y + op.radius + 16);
        ctx.fillText('α=1.00', op.center.x - 18, op.center.y + op.radius + 28);
    }

    renderKBitmasksInspector() {
        const ctx = this.kMaskCtx;
        const bw = this.kMaskCanvas.width;
        const bh = this.kMaskCanvas.height;
        const K = MathSDF.clamp(Math.round(this.params.K), 2, 8);

        ctx.clearRect(0, 0, bw, bh);
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(0, 0, bw, bh);

        ctx.fillStyle = '#f8fafc';
        ctx.font = 'bold 11px sans-serif';
        ctx.fillText(`K-Bitmasks Array (K = ${K})`, 12, 20);
        ctx.fillStyle = '#94a3b8';
        ctx.font = '10px monospace';
        ctx.fillText(`${K} × 32 bits = ${K * 32} subpixel OIT slots`, 12, 34);

        const bitGrid = [
            [null, 28, 29, 30, 31, null],
            [22, 23, 24, 25, 26, 27],
            [16, 17, 18, 19, 20, 21],
            [10, 11, 12, 13, 14, 15],
            [4, 5, 6, 7, 8, 9],
            [null, 0, 1, 2, 3, null]
        ];

        const ownerColor = {
            102: '#f59e0b',
            101: '#06b6d4',
            103: '#ec4899',
            15: '#ef4444'
        };

        // Responsive layout: 2 cols for K<=4, 4 cols for K>4
        const cols = K <= 4 ? 2 : 4;
        const cellSize = K <= 4 ? 11 : 7;
        const cellGap = K <= 4 ? 2 : 1;
        const gridW = 6 * cellSize + 5 * cellGap;
        const slotPadX = cols === 2 ? 32 : 11;
        const startX = Math.floor((bw - (cols * gridW + (cols - 1) * slotPadX)) / 2);
        const startY = 58;
        const rowStride = gridW + (K <= 4 ? 26 : 24);

        for (let k = 0; k < K; k++) {
            const colIdx = k % cols;
            const rowIdx = Math.floor(k / cols);
            const gx = startX + colIdx * (gridW + slotPadX);
            const gy = startY + rowIdx * rowStride;

            ctx.fillStyle = '#cbd5e1';
            ctx.font = 'bold 9px monospace';
            ctx.fillText(`k_masks[${k}]`, gx, gy - 6);

            for (let r = 0; r < 6; r++) {
                for (let c = 0; c < 6; c++) {
                    const b = bitGrid[r][c];
                    const px = gx + c * (cellSize + cellGap);
                    const py = gy + r * (cellSize + cellGap);
                    if (b === null) {
                        ctx.fillStyle = 'rgba(51, 65, 85, 0.2)';
                        ctx.fillRect(px, py, cellSize, cellSize);
                    } else {
                        const owner = this.kOwners[k][b];
                        ctx.fillStyle = owner ? (ownerColor[owner] || '#e2e8f0') : '#1e293b';
                        ctx.fillRect(px, py, cellSize, cellSize);
                    }
                }
            }
        }

        // Composite Summary & Final Pixel Swatch
        const sy = 258;
        ctx.strokeStyle = '#334155';
        ctx.beginPath();
        ctx.moveTo(12, sy - 8);
        ctx.lineTo(bw - 12, sy - 8);
        ctx.stroke();

        ctx.fillStyle = '#f8fafc';
        ctx.font = 'bold 11px sans-serif';
        ctx.fillText('Order-Independent Composite Weights', 12, sy + 8);

        const entries = [
            { id: 102, label: 'Amber L1', color: '#f59e0b', w: this.layerSummary[102]?.weight || 0, L: this.layerSummary[102]?.L || 0 },
            { id: 101, label: 'Cyan L2', color: '#06b6d4', w: this.layerSummary[101]?.weight || 0, L: this.layerSummary[101]?.L || 0 },
            { id: 103, label: 'Magenta L3', color: '#ec4899', w: this.layerSummary[103]?.weight || 0, L: this.layerSummary[103]?.L || 0 },
            { id: 15, label: 'Opaque', color: '#ef4444', w: this.layerSummary[15]?.weight || 0, L: this.layerSummary[15]?.L || 0 },
            { id: 0, label: 'Sky BG', color: '#334155', w: this.bgWeight, L: 0 }
        ];

        let lineY = sy + 26;
        entries.forEach((ent) => {
            ctx.fillStyle = ent.color;
            ctx.fillRect(12, lineY - 8, 9, 9);
            ctx.fillStyle = '#cbd5e1';
            ctx.font = '10px monospace';
            const slotTxt = ent.id === 0 ? '' : ` (L=${ent.L})`;
            ctx.fillText(`${ent.label.padEnd(10, ' ')} ${(ent.w * 100).toFixed(1).padStart(5, ' ')}%${slotTxt}`, 26, lineY);
            lineY += 16;
        });

        // Stacked coverage bar
        const barY = lineY + 4;
        const barW = bw - 24;
        let curX = 12;
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(12, barY, barW, 14);
        entries.forEach((ent) => {
            const segW = barW * MathSDF.clamp(ent.w, 0, 1);
            if (segW > 0.5) {
                ctx.fillStyle = ent.color;
                ctx.fillRect(curX, barY, segW, 14);
                curX += segW;
            }
        });

        // Final Composited Swatch
        const swY = barY + 24;
        ctx.fillStyle = '#94a3b8';
        ctx.font = 'bold 10px sans-serif';
        ctx.fillText('Final Composited Pixel:', 12, swY + 18);

        ctx.fillStyle = `rgb(${this.finalColor[0]}, ${this.finalColor[1]}, ${this.finalColor[2]})`;
        ctx.fillRect(bw - 88, swY + 2, 76, 24);
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(bw - 88, swY + 2, 76, 24);
    }
}

// --- FILE: simulation/js/comparison_view.js ---
/**
 * comparison_view.js
 * Stage 6: Real-Time Side-by-Side Pixel Grid Comparison
 * Compares: No AA (1 ray) vs Brute-Force SSAA (4 rays) vs CTSS Only (1 cone) vs CTSS + SER (1 cone)
 */


class ComparisonView {
    constructor(canvas, options = {}) {
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
        this.angle = 0.28;
        this.isDragging = false;
        this.lastMouseX = 0;

        this.params = {
            tileRes: 56,
            rotSpeed: 0.3,
            showGrid: false
        };

        // Synchronous offscreen buffer avoids async createImageBitmap flicker
        this.offCanvas = document.createElement('canvas');
        this.offCanvas.width = this.params.tileRes;
        this.offCanvas.height = this.params.tileRes;
        this.offCtx = this.offCanvas.getContext('2d');

        this.setupEvents();
    }

    setParam(key, val) {
        if (this.params[key] !== undefined) {
            this.params[key] = val;
            if (key === 'tileRes') {
                this.offCanvas.width = val;
                this.offCanvas.height = val;
            }
        }
    }

    setupEvents() {
        this.canvas.addEventListener('mousedown', (e) => {
            this.isDragging = true;
            this.lastMouseX = e.clientX;
        });

        window.addEventListener('mousemove', (e) => {
            if (!this.isDragging) return;
            const dx = e.clientX - this.lastMouseX;
            this.lastMouseX = e.clientX;
            this.angle += dx * 0.012;
        });

        window.addEventListener('mouseup', () => {
            this.isDragging = false;
        });
    }

    update(dt) {
        if (!this.isDragging) {
            this.angle += dt * 0.0006 * this.params.rotSpeed;
        }
    }

    render() {
        const ctx = this.ctx;
        const w = this.canvas.width;
        const h = this.canvas.height;

        ctx.clearRect(0, 0, w, h);

        const halfW = w / 2;
        const halfH = h / 2;

        this.renderTile(ctx, 0, 0, halfW, halfH, '1. No AA (Sphere Tracing Baseline)', 'no_aa', '#f43f5e', '1 Ray/Pixel | Aliased Silhouette + Aliased Crease');
        this.renderTile(ctx, halfW, 0, halfW, halfH, '2. Brute-Force 4× SSAA', 'ssaa', '#38bdf8', '4 Rays/Pixel | 4× Compute Cost, Smoothed');
        this.renderTile(ctx, 0, halfH, halfW, halfH, '3. CTSS Only (Cone-Traced)', 'ctss', '#fbbf24', '1 Cone/Pixel | Smooth Silhouette, Aliased Internal Crease');
        this.renderTile(ctx, halfW, halfH, halfW, halfH, '4. CTSS + SER (Full Pipeline)', 'ctss_ser', '#10b981', '1 Cone/Pixel | Smooth Silhouette & Analytical Crease');

        // Quadrant dividers
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(halfW, 0); ctx.lineTo(halfW, h);
        ctx.moveTo(0, halfH); ctx.lineTo(w, halfH);
        ctx.stroke();
    }

    renderTile(ctx, rx, ry, rw, rh, title, mode, badgeColor, subtext) {
        ctx.fillStyle = '#090d16';
        ctx.fillRect(rx, ry, rw, rh);

        const margin = 10;
        const headerH = 44;
        const renderW = rw - margin * 2;
        const renderH = rh - headerH - margin;
        const res = this.params.tileRes;

        const imgData = this.offCtx.createImageData(res, res);
        const data = imgData.data;

        const cosA = Math.cos(this.angle);
        const sinA = Math.sin(this.angle);
        const pixelSize = 2.6 / res;

        for (let py = 0; py < res; py++) {
            for (let px = 0; px < res; px++) {
                const u = (px / (res - 1)) * 2 - 1;
                const v = (py / (res - 1)) * 2 - 1;

                const ru = (u * cosA - v * sinA) * 1.3;
                const rv = (u * sinA + v * cosA) * 1.3;

                const color = this.evaluatePixel(ru, rv, mode, pixelSize);
                const idx = (py * res + px) * 4;
                data[idx] = color.r;
                data[idx + 1] = color.g;
                data[idx + 2] = color.b;
                data[idx + 3] = 255;
            }
        }

        this.offCtx.putImageData(imgData, 0, 0);

        ctx.save();
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(this.offCanvas, rx + margin, ry + headerH, renderW, renderH);

        if (this.params.showGrid) {
            ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
            ctx.lineWidth = 0.6;
            const stepX = renderW / res;
            const stepY = renderH / res;
            ctx.beginPath();
            for (let i = 1; i < res; i++) {
                ctx.moveTo(rx + margin + i * stepX, ry + headerH);
                ctx.lineTo(rx + margin + i * stepX, ry + headerH + renderH);
                ctx.moveTo(rx + margin, ry + headerH + i * stepY);
                ctx.lineTo(rx + margin + renderW, ry + headerH + i * stepY);
            }
            ctx.stroke();
        }
        ctx.restore();

        // Tile Title & Badge
        ctx.fillStyle = '#f8fafc';
        ctx.font = 'bold 12px sans-serif';
        ctx.fillText(title, rx + 14, ry + 20);

        ctx.fillStyle = badgeColor;
        ctx.font = '10px monospace';
        ctx.fillText(subtext, rx + 14, ry + 35);
    }

    // SDF of a crisp wedged diamond prism so outer silhouette + internal ridge are both stressed
    prismSDF(x, y) {
        const dBox = MathSDF.sdBox({ x, y }, { x: 0, y: 0 }, { x: 0.72, y: 0.56 }, 0.0);
        // Angled roof cutoff for sharp apex silhouette
        const dRoof = Math.abs(x) * 0.55 + y * 0.8 - 0.52;
        return Math.max(dBox, dRoof);
    }

    evaluatePixel(x, y, mode, pixelSize) {
        const colLeft = { r: 16, g: 185, b: 129 };   // Emerald left facet
        const colRight = { r: 168, g: 85, b: 247 };  // Purple right facet
        const colBg = { r: 15, g: 23, b: 42 };       // Dark sky background

        const dEdge = this.prismSDF(x, y);
        const dCrease = x; // Internal sharp ridge splitting left & right faces

        if (mode === 'no_aa') {
            if (dEdge >= 0) return colBg;
            return dCrease < 0 ? colLeft : colRight;
        }

        if (mode === 'ssaa') {
            let r = 0, g = 0, b = 0;
            const subOffsets = [
                [-0.25, -0.25], [0.25, -0.25],
                [-0.25, 0.25], [0.25, 0.25]
            ];
            subOffsets.forEach(([ox, oy]) => {
                const sx = x + ox * pixelSize;
                const sy = y + oy * pixelSize;
                if (this.prismSDF(sx, sy) >= 0) {
                    r += colBg.r; g += colBg.g; b += colBg.b;
                } else if (sx < 0) {
                    r += colLeft.r; g += colLeft.g; b += colLeft.b;
                } else {
                    r += colRight.r; g += colRight.g; b += colRight.b;
                }
            });
            return { r: Math.round(r / 4), g: Math.round(g / 4), b: Math.round(b / 4) };
        }

        // Smooth silhouette occlusion within one pixel cone radius
        const silOcc = MathSDF.clamp(0.5 - dEdge / pixelSize, 0.0, 1.0);
        if (silOcc <= 0.001) return colBg;

        if (mode === 'ctss') {
            // Silhouette is anti-aliased by CTSS cone coverage, but internal crease remains 1-bit binary!
            const facet = dCrease < 0 ? colLeft : colRight;
            return {
                r: Math.round(MathSDF.lerp(colBg.r, facet.r, silOcc)),
                g: Math.round(MathSDF.lerp(colBg.g, facet.g, silOcc)),
                b: Math.round(MathSDF.lerp(colBg.b, facet.b, silOcc))
            };
        }

        if (mode === 'ctss_ser') {
            // Both outer silhouette AND internal ridge crease are resolved analytically!
            const creaseT = MathSDF.clamp(0.5 + dCrease / pixelSize, 0.0, 1.0);
            const facetR = MathSDF.lerp(colLeft.r, colRight.r, creaseT);
            const facetG = MathSDF.lerp(colLeft.g, colRight.g, creaseT);
            const facetB = MathSDF.lerp(colLeft.b, colRight.b, creaseT);

            return {
                r: Math.round(MathSDF.lerp(colBg.r, facetR, silOcc)),
                g: Math.round(MathSDF.lerp(colBg.g, facetG, silOcc)),
                b: Math.round(MathSDF.lerp(colBg.b, facetB, silOcc))
            };
        }

        return colBg;
    }
}

// --- FILE: simulation/js/app.js ---
/**
 * app.js
 * Main simulation orchestrator, 6-stage pipeline coordinator, and interactive inspector engine
 */







const PARAMETER_INFO = {
    // Stage 1: SDF & CSG Lab
    csgOp: {
        title: "CSG Boolean Operator (Union / Intersect / Subtract / Smooth)",
        code: "opU() / min() / max() / opSmoothMin2() in ctss.frag",
        desc: "Combines multiple scalar fields using pure algebraic min/max rules instead of computing polygon mesh intersections.",
        animEffect: "Transforms the white zero-level contour boundary (d = 0) and bends the surrounding distance isolines in real time.",
        finalResult: "Enables dynamic shapes, bevels, and boolean cutouts in shader scenes with zero vertex rebuilds."
    },
    smoothK: {
        title: "Smooth Union Blend Radius (k)",
        code: "opSmoothMin2(dA, dB, k)",
        desc: "Controls the width of the polynomial smoothing region where Shape A and Shape B blend seamlessly together.",
        animEffect: "Widens or tightens the smooth bridge connecting the circle and rounded box while updating interior/exterior contours.",
        finalResult: "Produces organic fillets and liquid-like transitions without triangle tessellation artifacts."
    },
    isolineStep: {
        title: "Contour Isoline Spacing",
        code: "cos(d / step * 2π)",
        desc: "Visualizes constant-distance shells around the surface. Notice how an exact SDF maintains equally spaced rings (|∇f| = 1).",
        animEffect: "Increases or decreases the density of rings painted across the empty background and inside the object.",
        finalResult: "Highlights regions where operations like non-uniform scaling or sharp intersections distort |∇f| away from 1.0."
    },
    showField: {
        title: "Scalar Field Heatmap Toggle",
        code: "d > 0 (Outside Blue) | d < 0 (Inside Rose)",
        desc: "Displays the sign and magnitude of f(p) at every pixel: negative values lie inside the solid; positive values lie in empty air.",
        animEffect: "Toggles the ocean-blue / crimson scalar field backdrop underneath the scene silhouettes.",
        finalResult: "Builds direct visual intuition for how the GPU queries spatial distance anywhere in 3D space."
    },
    showProbeCircle: {
        title: "Unbounding Sphere & Gradient Probe",
        code: "calcNormal(pos) ≈ ∇f(p) / |∇f(p)|",
        desc: "Draws a circle of radius |f(p)| around the draggable probe point, plus the finite-difference spatial gradient vector.",
        animEffect: "Updates the golden/red safety circle and emerald normal vector as you drag Probe p around shapes.",
        finalResult: "Demonstrates why f(p) guarantees a ray can jump distance |d| without touching any surface (Hart's Theorem)."
    },

    // Stage 2: Sphere Tracing & Aliasing
    stepSizeMult: {
        title: "Step Size Multiplier (SPHERE_TRACE_STEPSIZE_MULT)",
        code: "SPHERE_TRACE_STEPSIZE_MULT = 1.0 (ctss.frag:46)",
        desc: "Scalar factor applied to the SDF distance at every sphere-tracing step along the ray.",
        animEffect: "Shrinks or enlarges the raymarch step distance inside each yellow unbounding sphere, changing the total step count.",
        finalResult: "Values < 1.0 prevent overshooting in non-Eikonal SDFs (where |∇f| > 1) at the cost of extra raymarch iterations."
    },
    enableSSAA: {
        title: "Brute-Force 4× SSAA Comparison",
        code: "u_aa_factor = 2 (2×2 subpixel rays in ctss.frag:1205)",
        desc: "Conventional Super-Sample Anti-Aliasing casts multiple thin 1D rays offset across each pixel footprint.",
        animEffect: "Draws 4 dashed subpixel rays (Red = Hit, Blue = Miss) and splits the center pixel in the 3×3 sensor inset.",
        finalResult: "Smooths binary staircase edges, but multiplies expensive SDF evaluations by 4× to 16× per pixel."
    },

    // Stage 3: CTSS & 32-bit Bitmasks
    tanTheta: {
        title: "Cone Opening Half-Angle (tan θ)",
        code: "tan_theta = 2.0 * PIXEL_SIZE_MULT / u_resolution.y / FOCAL_LENGTH",
        desc: "Controls how rapidly the volumetric pixel cone widens with depth: Rc(t) = t · tan θ.",
        animEffect: "Widens or narrows the blue cone frustum and tip disk, changing where objects cross occlusion thresholds.",
        finalResult: "Matches the cone cross-section to physical screen pixel width. Too narrow drops anti-aliasing; too wide blurs edges."
    },
    occlusionSoft: {
        title: "Soft Hit Entry Threshold (OCCLUSION_SOFT)",
        code: "OCCLUSION_SOFT = 0.0 - 0.01 (ctss.frag:41)",
        desc: "Minimum cone occlusion (1 - d/Rc)/2 at which the outer skirt of the cone first grazes an object silhouette.",
        animEffect: "Sets when the cone opens a sample window (t_in) and begins recording peripheral subpixel bits.",
        finalResult: "Captures subpixel silhouettes accurately even when the center ray completely misses the geometry."
    },
    occlusionHard: {
        title: "Hard Hit Centerline Threshold (OCCLUSION_HARD)",
        code: "OCCLUSION_HARD = 0.5 - 0.01 (ctss.frag:42)",
        desc: "Occlusion threshold (0.5) indicating the central ray axis has entered the solid geometry (d ≤ 0).",
        animEffect: "Turns the captured sample indicator orange/red and anchors primary shading position t_s.",
        finalResult: "Distinguishes grazing peripheral silhouettes from direct surface hits along the pixel center."
    },
    occlusionStop: {
        title: "Full Hit Stop Threshold (OCCLUSION_STOP)",
        code: "OCCLUSION_STOP = 1.0 - 0.01 (ctss.frag:43)",
        desc: "Occlusion level at which 100% of the cone cross-section is blocked by an opaque object, terminating the march.",
        animEffect: "Controls whether the cone stops immediately at 0.5 (Relaxed mode) or marches past partial silhouettes until 0.99 (Full CTSS).",
        finalResult: "Setting ~0.99 enables multiple overlapping depth silhouettes to accumulate into the 32-bit mask along one ray."
    },

    // Stage 4: Subpixel Edge Reconstruction (SER)
    creaseAngleDeg: {
        title: "Crease Apex Angle (Geometric Corner)",
        code: "Two-plane SDF corner crease test",
        desc: "Adjusts the dihedral angle between the emerald left facet and purple right facet meeting at the sharp apex.",
        animEffect: "Sharpens or widens the corner crease underneath the subpixel cone footprint.",
        finalResult: "Tests how SER resolves hard cube edges and architectural chamfers without blurring the corner."
    },
    cosSimMax: {
        title: "Normal Cosine Similarity Max (SER_COSSIM_THRESHOLD_MAX)",
        code: "SER_COSSIM_THRESHOLD_MAX = 0.999 (ctss.frag:57)",
        desc: "Trigger threshold on dot(nPrimary, nLarge). If micro and macro normals diverge below this value, an internal edge exists inside the cone.",
        animEffect: "Switches the analytical dashboard between 'CREASE DETECTED' (green) and 'SKIP SER' (red).",
        finalResult: "Ensures expensive analytical two-plane intersection runs only on sharp creases, keeping flat surfaces fast."
    },
    coneMultCos: {
        title: "Macro Normal Scale (SER_CONE_MULT_COS)",
        code: "calcNormalH4(pos, SER_CONE_MULT_COS * coneRadius)",
        desc: "Step scale h = mult · Rc used to sample the wide macro normal and discrete Laplacian curvature κ across the cone width.",
        animEffect: "Changes how much nLarge (amber arrow) tilts across the opposite face when near a crease.",
        finalResult: "Too small misses corners; too large allows nearby unrelated geometry to trigger false creases."
    },
    coneMult: {
        title: "Secondary Plane Search Distance (SER_CONE_MULT)",
        code: "SER_CONE_MULT = 1.0 (ctss.frag:55)",
        desc: "Distance along searchDir to step across the cone footprint and sample the opposing facet normal nSecondary.",
        animEffect: "Stretches the pink searchDir arrow and relocates the purple nSecondary sample point.",
        finalResult: "Locates the secondary face so SER can solve the analytical 2-plane intersection xi within the pixel."
    },

    // Stage 5: K-Bitmasks Transparency
    transK: {
        title: "Transparency Bitmask Layers K (u_transparency_k)",
        code: "int k_masks[8]; K = clamp(u_transparency_k, 2, 8) (ctss.frag:1071)",
        desc: "Number of independent 32-bit visibility masks allocated per pixel to resolve non-binary alpha without depth sorting.",
        animEffect: "Dynamically adds/removes bitmask grids (2×32 up to 8×32 subpixel slots) in the right-hand array visualizer.",
        finalResult: "Higher K reduces alpha quantization steps (L = round(α·K)), producing smoother multi-layer gradients with slightly more bit ops."
    },
    alpha1: {
        title: "Layer 1 Opacity: Amber Box (u_transparent_alpha_1)",
        code: "ID 102 (Amber Slab) -> L1 = round(α · K)",
        desc: "Opacity of the front-most Amber slab. When hit at full occlusion, querySDF marks hitTransL1 = true and continues the ray.",
        animEffect: "Changes the visual opacity of Amber L1 and alters how many of the K bitmask slots (L) Amber claims.",
        finalResult: "Controls how much light passes through Layer 1 to reveal Cyan L2, Magenta L3, and the Opaque backdrop behind it."
    },
    alpha2: {
        title: "Layer 2 Opacity: Cyan Sphere (u_transparent_alpha_2)",
        code: "ID 101 (Cyan Sphere) -> L2 = round(α · K)",
        desc: "Opacity of the middle Cyan sphere. Overlapping edges generate fractional geometric bitmasks combined with alpha slots.",
        animEffect: "Updates Cyan's bitmask claim count L and shifts its contribution to the final composited pixel swatch.",
        finalResult: "Demonstrates combined subpixel silhouette AA + volumetric alpha transparency in a single pass."
    },
    alpha3: {
        title: "Layer 3 Opacity: Magenta Box (u_transparent_alpha_3)",
        code: "ID 103 (Magenta Slab) -> L3 = round(α · K)",
        desc: "Opacity of the third semi-transparent Magenta slab behind Cyan, prior to reaching the opaque backdrop.",
        animEffect: "Claims remaining open bits in k_masks[k] (& ~k_masks[k]) across unoccupied mask layers.",
        finalResult: "Shows multi-layer depth transparency accumulation completely without a per-pixel linked fragment buffer."
    },
    showTransLayers: {
        title: "Independent Layer Visibility Toggles",
        code: "u_show_trans_1 / 2 / 3 in querySDF() (ctss.frag:497)",
        desc: "Matches keys 7/8/9 in the C++ OpenGL viewer to toggle individual transparent primitives in querySDF().",
        animEffect: "Instantly adds or removes Layer 1, 2, or 3 from the cone march and k_masks array.",
        finalResult: "Makes it easy to inspect how each individual layer consumes slots from remaining background transmission."
    },

    // Stage 6: Comparison Matrix
    compRes: {
        title: "Virtual Pixel Sensor Resolution",
        code: "Magnified discrete pixel grid (nearest-neighbor)",
        desc: "Sets the virtual pixel grid density for all 4 rendering methods side-by-side.",
        animEffect: "Coarser grids exaggerate individual pixel staircases; finer grids show higher-resolution smoothness.",
        finalResult: "Reveals why CTSS+SER looks indistinguishable from 4× SSAA even at aggressive pixel magnification."
    },
    compSpeed: {
        title: "Object Rotation Speed",
        code: "Interactive temporal aliasing stress test",
        desc: "Slowly rotates the two-facet prism to expose edge crawling ('shimmering') along diagonals and internal creases.",
        animEffect: "Spins the four comparison tiles simultaneously, or pause at 0.0 to drag manually with the mouse.",
        finalResult: "Demonstrates temporal stability: No AA crawls violently, CTSS crawls only on the crease, CTSS+SER remains stable."
    },
    compGrid: {
        title: "Pixel Boundary Grid Overlay",
        code: "Screen-space pixel cell boundaries",
        desc: "Draws hairline dividers between virtual pixels so you can inspect color transitions pixel by pixel.",
        animEffect: "Overlays a faint coordinate mesh on all 4 comparison quadrants.",
        finalResult: "Makes subpixel blending ratios easy to verify directly on the edge pixels."
    }
};

class SimulationApp {
    constructor() {
        this.currentStage = 'stage-sdf';
        this.lastTimestamp = performance.now();

        this.animSDF = new SDFLabAnimation(document.getElementById('canvas-sdf'));
        this.animSphere = new SphereTracingAnimation(document.getElementById('canvas-sphere'));
        this.animCTSS = new CTSSAnimation(
            document.getElementById('canvas-ctss'),
            document.getElementById('canvas-bitmask')
        );
        this.animSER = new SERAnimation(document.getElementById('canvas-ser'));
        this.animTrans = new TransparencyAnimation(
            document.getElementById('canvas-trans'),
            document.getElementById('canvas-kbitmasks')
        );
        this.animComp = new ComparisonView(document.getElementById('canvas-comparison'));

        this.setupTabs();
        this.setupControls();
        this.setupTooltips();
        this.startLoop();
    }

    setupTabs() {
        const tabButtons = document.querySelectorAll('.tab-btn');
        tabButtons.forEach(btn => {
            btn.addEventListener('click', () => this.switchTab(btn.dataset.tab));
        });

        // Also allow clicking the pipeline overview pills
        document.querySelectorAll('.pipe-node').forEach(node => {
            node.addEventListener('click', () => this.switchTab(node.dataset.tab));
        });
    }

    switchTab(tabId) {
        this.currentStage = tabId;

        document.querySelectorAll('.tab-btn').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.tab === tabId);
        });

        document.querySelectorAll('.pipe-node').forEach(node => {
            node.classList.toggle('active', node.dataset.tab === tabId);
        });

        document.querySelectorAll('.stage-panel').forEach(panel => {
            panel.classList.toggle('active', panel.id === tabId);
        });

        document.querySelectorAll('.params-group').forEach(group => {
            group.classList.toggle('active', group.dataset.group === tabId);
        });
    }

    setupControls() {
        // Stage 1: SDF & CSG Lab
        document.querySelectorAll('.csg-op-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                document.querySelectorAll('.csg-op-btn').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                this.animSDF.setParam('csgOp', btn.dataset.op);
            });
        });
        const s0Smooth = document.getElementById('s0-smooth-k');
        if (s0Smooth) s0Smooth.addEventListener('input', (e) => {
            const v = parseFloat(e.target.value);
            this.animSDF.setParam('smoothK', v);
            document.getElementById('s0-smooth-k-val').textContent = `${v.toFixed(0)} px`;
        });
        const s0Iso = document.getElementById('s0-isoline-step');
        if (s0Iso) s0Iso.addEventListener('input', (e) => {
            const v = parseFloat(e.target.value);
            this.animSDF.setParam('isolineStep', v);
            document.getElementById('s0-isoline-step-val').textContent = `${v.toFixed(0)} px`;
        });
        const s0Field = document.getElementById('s0-toggle-field');
        if (s0Field) s0Field.addEventListener('change', (e) => this.animSDF.setParam('showField', e.target.checked));
        const s0Probe = document.getElementById('s0-toggle-probe');
        if (s0Probe) s0Probe.addEventListener('change', (e) => this.animSDF.setParam('showProbeCircle', e.target.checked));

        // Stage 2: Sphere Tracing
        const s1Play = document.getElementById('s1-btn-play');
        const s1StepFwd = document.getElementById('s1-btn-step-fwd');
        const s1StepBwd = document.getElementById('s1-btn-step-bwd');
        const s1StepSize = document.getElementById('s1-step-size');
        const s1SSAA = document.getElementById('s1-toggle-ssaa');

        if (s1Play) s1Play.addEventListener('click', () => {
            this.animSphere.togglePlay();
            s1Play.textContent = this.animSphere.isPlaying ? '⏸ Pause' : '▶ Play';
        });
        if (s1StepFwd) s1StepFwd.addEventListener('click', () => this.animSphere.stepForward());
        if (s1StepBwd) s1StepBwd.addEventListener('click', () => this.animSphere.stepBackward());
        if (s1StepSize) s1StepSize.addEventListener('input', (e) => {
            const v = parseFloat(e.target.value);
            this.animSphere.setParam('stepSizeMult', v);
            document.getElementById('s1-step-size-val').textContent = v.toFixed(2);
        });
        if (s1SSAA) s1SSAA.addEventListener('change', (e) => {
            this.animSphere.setParam('enableSSAA', e.target.checked);
        });

        // Stage 3: CTSS
        const s2Play = document.getElementById('s2-btn-play');
        const s2Reset = document.getElementById('s2-btn-reset');
        const s2Tan = document.getElementById('s2-tan-theta');
        const s2Soft = document.getElementById('s2-occ-soft');
        const s2Hard = document.getElementById('s2-occ-hard');
        const s2Stop = document.getElementById('s2-occ-stop');

        if (s2Play) s2Play.addEventListener('click', () => {
            this.animCTSS.isPlaying = !this.animCTSS.isPlaying;
            s2Play.textContent = this.animCTSS.isPlaying ? '⏸ Pause' : '▶ Play';
        });
        if (s2Reset) s2Reset.addEventListener('click', () => {
            this.animCTSS.progress = 0.99;
            this.animCTSS.isPlaying = false;
            if (s2Play) s2Play.textContent = '▶ Play';
        });
        if (s2Tan) s2Tan.addEventListener('input', (e) => {
            const v = parseFloat(e.target.value);
            this.animCTSS.setParam('tanTheta', v);
            document.getElementById('s2-tan-theta-val').textContent = v.toFixed(3);
        });
        if (s2Soft) s2Soft.addEventListener('input', (e) => {
            const v = parseFloat(e.target.value);
            this.animCTSS.setParam('occlusionSoft', v);
            document.getElementById('s2-occ-soft-val').textContent = v.toFixed(2);
        });
        if (s2Hard) s2Hard.addEventListener('input', (e) => {
            const v = parseFloat(e.target.value);
            this.animCTSS.setParam('occlusionHard', v);
            document.getElementById('s2-occ-hard-val').textContent = v.toFixed(2);
        });
        if (s2Stop) s2Stop.addEventListener('input', (e) => {
            const v = parseFloat(e.target.value);
            this.animCTSS.setParam('occlusionStop', v);
            document.getElementById('s2-occ-stop-val').textContent = v.toFixed(2);
        });

        // Stage 4: SER
        const s3Angle = document.getElementById('s3-crease-angle');
        const s3CosSim = document.getElementById('s3-cossim-max');
        const s3ConeCos = document.getElementById('s3-cone-cos');
        const s3ConeMult = document.getElementById('s3-cone-mult');

        if (s3Angle) s3Angle.addEventListener('input', (e) => {
            const v = parseFloat(e.target.value);
            this.animSER.setParam('creaseAngleDeg', v);
            document.getElementById('s3-crease-angle-val').textContent = `${v}°`;
        });
        if (s3CosSim) s3CosSim.addEventListener('input', (e) => {
            const v = parseFloat(e.target.value);
            this.animSER.setParam('cosSimMax', v);
            document.getElementById('s3-cossim-max-val').textContent = v.toFixed(3);
        });
        if (s3ConeCos) s3ConeCos.addEventListener('input', (e) => {
            const v = parseFloat(e.target.value);
            this.animSER.setParam('coneMultCos', v);
            document.getElementById('s3-cone-cos-val').textContent = `${v.toFixed(1)}×`;
        });
        if (s3ConeMult) s3ConeMult.addEventListener('input', (e) => {
            const v = parseFloat(e.target.value);
            this.animSER.setParam('coneMult', v);
            document.getElementById('s3-cone-mult-val').textContent = `${v.toFixed(1)}×`;
        });

        // Stage 5: K-Bitmasks Transparency
        const s4Play = document.getElementById('s4-btn-play');
        const s4Complete = document.getElementById('s4-btn-complete');
        const s4K = document.getElementById('s4-k-masks');
        const s4A1 = document.getElementById('s4-alpha-1');
        const s4A2 = document.getElementById('s4-alpha-2');
        const s4A3 = document.getElementById('s4-alpha-3');
        const s4L1 = document.getElementById('s4-show-l1');
        const s4L2 = document.getElementById('s4-show-l2');
        const s4L3 = document.getElementById('s4-show-l3');

        if (s4Play) s4Play.addEventListener('click', () => {
            this.animTrans.isPlaying = !this.animTrans.isPlaying;
            s4Play.textContent = this.animTrans.isPlaying ? '⏸ Pause' : '▶ Play';
        });
        if (s4Complete) s4Complete.addEventListener('click', () => {
            this.animTrans.progress = 1.0;
            this.animTrans.isPlaying = false;
            if (s4Play) s4Play.textContent = '▶ Play';
        });
        if (s4K) s4K.addEventListener('input', (e) => {
            const v = parseInt(e.target.value, 10);
            this.animTrans.setParam('K', v);
            document.getElementById('s4-k-masks-val').textContent = `${v} (${v * 32} bits)`;
        });
        if (s4A1) s4A1.addEventListener('input', (e) => {
            const v = parseFloat(e.target.value);
            this.animTrans.setParam('alpha1', v);
            document.getElementById('s4-alpha-1-val').textContent = v.toFixed(2);
        });
        if (s4A2) s4A2.addEventListener('input', (e) => {
            const v = parseFloat(e.target.value);
            this.animTrans.setParam('alpha2', v);
            document.getElementById('s4-alpha-2-val').textContent = v.toFixed(2);
        });
        if (s4A3) s4A3.addEventListener('input', (e) => {
            const v = parseFloat(e.target.value);
            this.animTrans.setParam('alpha3', v);
            document.getElementById('s4-alpha-3-val').textContent = v.toFixed(2);
        });
        if (s4L1) s4L1.addEventListener('change', (e) => this.animTrans.setParam('showL1', e.target.checked));
        if (s4L2) s4L2.addEventListener('change', (e) => this.animTrans.setParam('showL2', e.target.checked));
        if (s4L3) s4L3.addEventListener('change', (e) => this.animTrans.setParam('showL3', e.target.checked));

        // Stage 6: Comparison Matrix
        const s5Res = document.getElementById('s5-tile-res');
        const s5Speed = document.getElementById('s5-rot-speed');
        const s5Grid = document.getElementById('s5-toggle-grid');

        if (s5Res) s5Res.addEventListener('input', (e) => {
            const v = parseInt(e.target.value, 10);
            this.animComp.setParam('tileRes', v);
            document.getElementById('s5-tile-res-val').textContent = `${v}×${v}`;
        });
        if (s5Speed) s5Speed.addEventListener('input', (e) => {
            const v = parseFloat(e.target.value);
            this.animComp.setParam('rotSpeed', v);
            document.getElementById('s5-rot-speed-val').textContent = `${v.toFixed(1)}×`;
        });
        if (s5Grid) s5Grid.addEventListener('change', (e) => this.animComp.setParam('showGrid', e.target.checked));
    }

    setupTooltips() {
        const tooltipBox = document.getElementById('param-tooltip-card');
        const titleEl = document.getElementById('tooltip-title');
        const codeEl = document.getElementById('tooltip-code');
        const descEl = document.getElementById('tooltip-desc');
        const animEl = document.getElementById('tooltip-anim');
        const resultEl = document.getElementById('tooltip-result');

        document.querySelectorAll('[data-param-key]').forEach(el => {
            const info = PARAMETER_INFO[el.dataset.paramKey];
            if (!info) return;

            const showInfo = () => {
                titleEl.textContent = info.title;
                codeEl.textContent = info.code;
                descEl.textContent = info.desc;
                animEl.textContent = info.animEffect;
                resultEl.textContent = info.finalResult;
                tooltipBox.classList.add('visible');
            };

            el.addEventListener('mouseenter', showInfo);
            el.addEventListener('focusin', showInfo);
        });
    }

    startLoop() {
        const loop = (timestamp) => {
            const dt = Math.min(100, timestamp - this.lastTimestamp);
            this.lastTimestamp = timestamp;

            if (this.currentStage === 'stage-sdf') {
                this.animSDF.update(dt);
                this.animSDF.render();
            } else if (this.currentStage === 'stage-sphere') {
                this.animSphere.update(dt);
                this.animSphere.render();
            } else if (this.currentStage === 'stage-ctss') {
                this.animCTSS.update(dt);
                this.animCTSS.render();
            } else if (this.currentStage === 'stage-ser') {
                this.animSER.update(dt);
                this.animSER.render();
            } else if (this.currentStage === 'stage-transparency') {
                this.animTrans.update(dt);
                this.animTrans.render();
            } else if (this.currentStage === 'stage-comparison') {
                this.animComp.update(dt);
                this.animComp.render();
            }

            requestAnimationFrame(loop);
        };
        requestAnimationFrame(loop);
    }
}

window.addEventListener('DOMContentLoaded', () => {
    window.app = new SimulationApp();
});

})();
