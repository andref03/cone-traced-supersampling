/**
 * animation_transparency.js
 * Stage 5: Order-Independent Transparency via K-Bitmasks (TVCG 2023 Sec. VI)
 * Matches multi-layer querySDF ray continuation & k_masks[8] accumulation in cpp/shaders/ctss.frag
 */

import { MathSDF } from './math_sdf.js';

export class TransparencyAnimation {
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
