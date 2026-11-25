/**
 * app.js
 * Main simulation orchestrator, 6-stage pipeline coordinator, and interactive inspector engine
 */

import { SDFLabAnimation } from './animation_sdf.js';
import { SphereTracingAnimation } from './animation_sphere.js';
import { CTSSAnimation } from './animation_ctss.js';
import { SERAnimation } from './animation_ser.js';
import { TransparencyAnimation } from './animation_transparency.js';
import { ComparisonView } from './comparison_view.js';

export const PARAMETER_INFO = {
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
