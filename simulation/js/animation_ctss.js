/**
 * animation_ctss.js
 * Stage 3: Cone-Traced Supersampling (CTSS) & the 32-Bit Visibility Bitmask
 */

import { MathSDF } from './math_sdf.js';

export class CTSSAnimation {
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
