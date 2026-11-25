/**
 * animation_ser.js
 * Stage 4: Subpixel Edge Reconstruction (SER) & Analytical Two-Plane Intersection
 */

import { MathSDF } from './math_sdf.js';

export class SERAnimation {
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
