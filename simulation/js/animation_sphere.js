/**
 * animation_sphere.js
 * Stage 2: Classical Sphere Tracing (Hart 1996) and the Root Cause of Aliasing
 */

import { MathSDF } from './math_sdf.js';

export class SphereTracingAnimation {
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
