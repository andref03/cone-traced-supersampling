/**
 * animation_sdf.js
 * Stage 1: Signed Distance Fields (SDFs), CSG Operators, Isolines & Spatial Gradients
 */

import { MathSDF } from './math_sdf.js';

export class SDFLabAnimation {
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
