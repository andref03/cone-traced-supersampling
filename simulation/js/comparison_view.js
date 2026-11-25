/**
 * comparison_view.js
 * Stage 6: Real-Time Side-by-Side Pixel Grid Comparison
 * Compares: No AA (1 ray) vs Brute-Force SSAA (4 rays) vs CTSS Only (1 cone) vs CTSS + SER (1 cone)
 */

import { MathSDF } from './math_sdf.js';

export class ComparisonView {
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
