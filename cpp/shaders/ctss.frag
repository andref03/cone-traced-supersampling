#version 430 core

#ifndef SCENE
#define SCENE 1
#endif

#define SCENE_PRIMITIVES          1
#define SCENE_TRANSPARENCY        2
#define SCENE_SPONZA              3
#define SCENE_GRID_BOX            4
#define SCENE_TRANSPARENCY_LAYERS 5
#define SCENE_TRANSPARENCY_ROW    6
#define SCENE_TRANSPARENCY_9LAYERS 7

in vec2 v_uv;
out vec4 FragColor;

// Host Uniforms
uniform vec2  u_resolution;
uniform vec4  u_mouse;
uniform float u_time;
uniform int   u_aa_factor;            // 1: 1spp, 2: 4spp, 3: 9spp, 4: 16spp
uniform bool  u_use_ctss;             // true: CTSS, false: standard sphere tracing
uniform bool  u_use_ser;              // true: Subpixel Edge Reconstruction
uniform bool  u_use_transparency;     // true: K-Bitmasks transparency
uniform int   u_transparency_k;       // 2..8
uniform float u_transparent_alpha_1;  // 0.05..0.95 (ID 101 Cyan)
uniform float u_transparent_alpha_2;  // 0.05..0.95 (ID 102 Amber)
uniform float u_transparent_alpha_3;  // 0.05..0.95 (ID 103 Magenta)
uniform bool  u_show_trans_1;         // Layer 1 visibility (ID 102 Amber)
uniform bool  u_show_trans_2;         // Layer 2 visibility (ID 101 Cyan)
uniform bool  u_show_trans_3;         // Layer 3 visibility (ID 103 Magenta)
uniform int   u_max_steps;            // default 2048
uniform bool  u_camera_static;        // default true
uniform bool  u_hq_screenshot;        // true: tiny capped steps/jumps for HQ screenshot
uniform bool  u_fix_bitmask_spillover;// legacy toggle compatibility -> dynamic mult bitmasks
uniform bool  u_fix_raymarch_jump;    // legacy toggle compatibility -> jump continue + ID guard
uniform bool  u_inverse_trans_march;  // legacy toggle compatibility -> inverse-SDF pass-through
uniform int   u_traversal_mode;       // 0: LegacySingle, 1: LegacyJump, 2: SkipMask, 3: InverseSDF, 4: SkipBorder
uniform int   u_bitmask_mode;         // 0: LegacyBreak, 1: FixedSpillover, 2: DynamicMult
uniform int   u_shadow_mode;          // 0: Opaque, 1: ScalarTranslucent, 2: ColoredTranslucent
uniform int   u_zero;                 // always 0 (prevents aggressive compiler loop unrolling)

#ifdef CTSS_ENABLE_INSPECT
struct InspectSampleGPU {
    vec4  geom;      // id, t_in, t_s, t_out
    vec4  metrics;   // occlusion, weight, alpha, 0
    vec4  nor;       // xyz normal
    vec4  nor2d;     // xy 2D normal
    vec4  color;     // rgb shaded color
    uvec4 masks;     // visMask, claimedBits, claimedSlots, 0
    uvec4 kMasks[8]; // exact claimed 32-bit mask per K slice (0..31)
};

layout(std430, binding = 0) buffer PixelInspectBuf {
    int   insNumSamples;
    int   insActiveK;
    int   insNumSteps;
    int   insHasFullHit;
    int   insHasSecondaryEdge;
    uint  insUnionMask;
    float insFinalT;
    float insBgWeight;
    vec4  insFinalColor;
    InspectSampleGPU insSamples[16];
};

uniform ivec2 u_inspect_pixel;
#endif

// Modular Strategy Modes
#define TRAVERSAL_LEGACY_SINGLE    0
#define TRAVERSAL_LEGACY_JUMP      1
#define TRAVERSAL_SKIP_MASK        2
#define TRAVERSAL_INVERSE_SDF      3
#define TRAVERSAL_SKIP_BORDER      4

#define BITMASK_LEGACY_BREAK       0
#define BITMASK_FIXED_SPILLOVER    1
#define BITMASK_DYNAMIC_MULT       2

#define SHADOW_OPAQUE              0
#define SHADOW_TRANSLUCENT_SCALAR  1
#define SHADOW_TRANSLUCENT_COLOR   2

#ifndef CTSS_ISOLATED_VARIANT
#define CTSS_ISOLATED_VARIANT 0
#endif

#if CTSS_ISOLATED_VARIANT
  #ifndef CTSS_CFG_USE_CTSS
  #define CTSS_CFG_USE_CTSS 1
  #endif
  #ifndef CTSS_CFG_USE_SER
  #define CTSS_CFG_USE_SER 1
  #endif
  #ifndef CTSS_CFG_USE_TRANSP
  #define CTSS_CFG_USE_TRANSP 0
  #endif
  #ifndef CTSS_CFG_TRAVERSAL
  #define CTSS_CFG_TRAVERSAL TRAVERSAL_INVERSE_SDF
  #endif
  #ifndef CTSS_CFG_BITMASK
  #define CTSS_CFG_BITMASK BITMASK_DYNAMIC_MULT
  #endif
  #ifndef CTSS_CFG_SHADOW
  #define CTSS_CFG_SHADOW SHADOW_TRANSLUCENT_COLOR
  #endif
#endif

bool ctssIsEnabled() {
#if CTSS_ISOLATED_VARIANT
    return (CTSS_CFG_USE_CTSS != 0);
#else
    return u_use_ctss;
#endif
}

bool ctssSerIsEnabled() {
#if CTSS_ISOLATED_VARIANT
    return (CTSS_CFG_USE_CTSS != 0) && (CTSS_CFG_USE_SER != 0);
#else
    return u_use_ctss && u_use_ser;
#endif
}

bool ctssTranspIsEnabled() {
#if CTSS_ISOLATED_VARIANT
    return (CTSS_CFG_USE_TRANSP != 0);
#else
    return u_use_transparency;
#endif
}

int ctssTraversalMode() {
#if CTSS_ISOLATED_VARIANT
    return CTSS_CFG_TRAVERSAL;
#else
    return u_traversal_mode;
#endif
}

int ctssBitmaskMode() {
#if CTSS_ISOLATED_VARIANT
    return CTSS_CFG_BITMASK;
#else
    return u_bitmask_mode;
#endif
}

int ctssShadowMode() {
#if CTSS_ISOLATED_VARIANT
    return CTSS_CFG_SHADOW;
#else
    return u_shadow_mode;
#endif
}

/* -------------------------------------------------------------------------- */
// CTSS / SER / Shading Parameters (matching render_defs.cginc & shading_defs.cginc)

#define CTSS_NUM_SAMPLES 16
#define OCCLUSION_EPS    0.01
#define OCCLUSION_SOFT   (0.0 - OCCLUSION_EPS)
#define OCCLUSION_HARD   (0.5 - OCCLUSION_EPS)
#define OCCLUSION_STOP   (1.0 - OCCLUSION_EPS)

#define MIN_SAMPLE_WEIGHT         0.01
#define SPHERE_TRACE_STEPSIZE_MULT 1.0
#define CONE_RAD_STEP_MULT        0.5

#define TMIN 0.01
#define TMAX 30.0

#define PIXEL_SIZE_MULT (1.0 / ((2.0 + sqrt(2.0)) / 2.0))
#define CONE_BACKTRACE_T(t, tanT) ((t) * (1.0 - (tanT) / (1.0 + (tanT))))

#define SER_CONE_MULT            1.0
#define SER_CONE_MULT_COS        2.0
#define SER_COSSIM_THRESHOLD_MAX 0.999
#define SER_CURVATURE_THRESHOLD  0.00001

#define NORMAL_IMPL_EPS 0.0001

// Shading defines
#define USE_SUN
#define USE_SUN_SDF
#define USE_AO
#define USE_SKY_SHADOW
#define USE_FOG
#define USE_CHECKERBOARD

#define FOG_COLOR vec3(0.9, 0.9, 1.2)
#define SKY_COLOR vec3(0.9, 0.9, 1.2)
#define CHECKERBOX_INTENSITY 0.85

#define MAX_SHADOW_STEPS    64
#define MIN_SHADOW_STEP_SIZE 0.01
#define MAX_SHADOW_STEP_SIZE 0.25
#define MIN_SHADOW_TRACE_T   0.001
#define MAX_SHADOW_TRACE_T   5.0

#if SCENE == SCENE_PRIMITIVES || SCENE == SCENE_TRANSPARENCY || SCENE == SCENE_TRANSPARENCY_LAYERS || SCENE == SCENE_TRANSPARENCY_ROW || SCENE == SCENE_TRANSPARENCY_9LAYERS
    #define FOG_FALLOFF        0.0001
    #define FOG_START_DISTANCE 1.0
    #define SUN_COLOR          vec3(1.00, 0.8, 0.60)
    #define SUN_DIR            normalize(vec3(-0.5, 0.4, -0.6))
    #define FOCAL_LENGTH       3.5
#elif SCENE == SCENE_SPONZA
    #define FOG_FALLOFF        0.000015
    #define FOG_START_DISTANCE 2.0
    #define SUN_COLOR          vec3(1.0, 1.0, 1.0)
    #define SUN_DIR            normalize(vec3(-0.1, 1.0, 0.75))
    #define FOCAL_LENGTH       2.5
#elif SCENE == SCENE_GRID_BOX
    #define GRID               vec3(0.2, 100.0, 0.2)
    #define GRID_TRACE
    #define FOG_FALLOFF        0.000015
    #define FOG_START_DISTANCE 2.0
    #define SUN_COLOR          vec3(1.00, 0.8, 0.60)
    #define SUN_DIR            normalize(vec3(0.5, 0.4, -0.6))
    #define FOCAL_LENGTH       6.0
#endif

/* -------------------------------------------------------------------------- */
// Math Utilities (math.cginc)

float dot2(vec2 v) { return dot(v, v); }
float dot2(vec3 v) { return dot(v, v); }
float ndot(vec2 a, vec2 b) { return a.x * b.x - a.y * b.y; }

vec3 opRepInd(vec3 p, vec3 c) {
    return floor((p + 0.5 * c) / c) - 0.5 * c;
}

vec3 opRep(vec3 p, vec3 s) {
    vec3 ps = p + s * 0.5;
    return mod(ps, s) - s * 0.5;
}

vec2 opU(vec2 d1, vec2 d2) {
    return (d1.x < d2.x) ? d1 : d2;
}

float rand2(vec2 co) {
    return fract(sin(dot(co, vec2(1.29898, 7.8233))) * 437.585453);
}

/* -------------------------------------------------------------------------- */
// SDF Primitives (primitives.cginc)

float sdPlane(vec3 p, float y) {
    return p.y - y;
}

float sdSphere(vec3 p, float s) {
    return length(p) - s;
}

float sdBox(vec3 p, vec3 b) {
    vec3 d = abs(p) - b;
    return min(max(d.x, max(d.y, d.z)), 0.0) + length(max(d, 0.0));
}

float sd2dBox(vec2 p, vec2 b) {
    vec2 q = abs(p) - b;
    return min(max(q.x, q.y), 0.0) + length(max(q, 0.0));
}

float sdRoundBox(vec3 p, vec3 b, float r) {
    vec3 q = abs(p) - b;
    return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0) - r;
}

float sdBoundingBox(vec3 p, vec3 b, float e) {
    p = abs(p) - b;
    vec3 q = abs(p + e) - e;
    return min(min(
        length(max(vec3(p.x, q.y, q.z), 0.0)) + min(max(p.x, max(q.y, q.z)), 0.0),
        length(max(vec3(q.x, p.y, q.z), 0.0)) + min(max(q.x, max(p.y, q.z)), 0.0)),
        length(max(vec3(q.x, q.y, p.z), 0.0)) + min(max(q.x, max(q.y, p.z)), 0.0));
}

float sdEllipsoid(vec3 p, vec3 r) {
    float k0 = length(p / r);
    float k1 = length(p / (r * r));
    return k0 * (k0 - 1.0) / k1;
}

float sdTorus(vec3 p, vec2 t) {
    return length(vec2(length(p.xz) - t.x, p.y)) - t.y;
}

float sdCappedTorus(vec3 p, vec2 sc, float ra, float rb) {
    p.x = abs(p.x);
    float k = (sc.y * p.x > sc.x * p.y) ? dot(p.xy, sc) : length(p.xy);
    return sqrt(dot(p, p) + ra * ra - 2.0 * ra * k) - rb;
}

float sdHexPrism(vec3 p, vec2 h) {
    const vec3 k = vec3(-0.8660254, 0.5, 0.57735);
    p = abs(p);
    p.xy -= 2.0 * min(dot(k.xy, p.xy), 0.0) * k.xy;
    vec2 d = vec2(
        length(p.xy - vec2(clamp(p.x, -k.z * h.x, k.z * h.x), h.x)) * sign(p.y - h.x),
        p.z - h.y);
    return min(max(d.x, d.y), 0.0) + length(max(d, 0.0));
}

float sdOctogonPrism(vec3 p, float r, float h) {
    const vec3 k = vec3(-0.9238795325, 0.3826834323, 0.4142135623);
    p = abs(p);
    p.xy -= 2.0 * min(dot(vec2(k.x, k.y), p.xy), 0.0) * vec2(k.x, k.y);
    p.xy -= 2.0 * min(dot(vec2(-k.x, k.y), p.xy), 0.0) * vec2(-k.x, k.y);
    p.xy -= vec2(clamp(p.x, -k.z * r, k.z * r), r);
    vec2 d = vec2(length(p.xy) * sign(p.y), p.z - h);
    return min(max(d.x, d.y), 0.0) + length(max(d, 0.0));
}

float sdCapsule(vec3 p, vec3 a, vec3 b, float r) {
    vec3 pa = p - a, ba = b - a;
    float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
    return length(pa - ba * h) - r;
}

float sdRoundCone(vec3 p, float r1, float r2, float h) {
    vec2 q = vec2(length(p.xz), p.y);
    float b = (r1 - r2) / h;
    float a = sqrt(1.0 - b * b);
    float k = dot(q, vec2(-b, a));
    if (k < 0.0) return length(q) - r1;
    if (k > a * h) return length(q - vec2(0.0, h)) - r2;
    return dot(q, vec2(a, b)) - r1;
}

float sdRoundCone(vec3 p, vec3 a, vec3 b, float r1, float r2) {
    vec3 ba = b - a;
    float l2 = dot(ba, ba);
    float rr = r1 - r2;
    float a2 = l2 - rr * rr;
    float il2 = 1.0 / l2;

    vec3 pa = p - a;
    float y = dot(pa, ba);
    float z = y - l2;
    float x2 = dot2(pa * l2 - ba * y);
    float y2 = y * y * l2;
    float z2 = z * z * l2;

    float k = sign(rr) * rr * rr * x2;
    if (sign(z) * a2 * z2 > k) return sqrt(x2 + z2) * il2 - r2;
    if (sign(y) * a2 * y2 < k) return sqrt(x2 + y2) * il2 - r1;
    return (sqrt(x2 * a2 * il2) + y * rr) * il2 - r1;
}

float sdTriPrism(vec3 p, vec2 h) {
    const float k = sqrt(3.0);
    h.x *= 0.5 * k;
    p.xy /= h.x;
    p.x = abs(p.x) - 1.0;
    p.y = p.y + 1.0 / k;
    if (p.x + k * p.y > 0.0) p.xy = vec2(p.x - k * p.y, -k * p.x - p.y) / 2.0;
    p.x -= clamp(p.x, -2.0, 0.0);
    float d1 = length(p.xy) * sign(-p.y) * h.x;
    float d2 = abs(p.z) - h.y;
    return length(max(vec2(d1, d2), 0.0)) + min(max(d1, d2), 0.0);
}

float sdCylinder(vec3 p, vec2 h) {
    vec2 d = abs(vec2(length(p.xz), p.y)) - h;
    return min(max(d.x, d.y), 0.0) + length(max(d, 0.0));
}

float sdCylinder(vec3 p, vec3 a, vec3 b, float r) {
    vec3 pa = p - a;
    vec3 ba = b - a;
    float baba = dot(ba, ba);
    float paba = dot(pa, ba);
    float x = length(pa * baba - ba * paba) - r * baba;
    float y = abs(paba - baba * 0.5) - baba * 0.5;
    float x2 = x * x;
    float y2 = y * y * baba;
    float d = (max(x, y) < 0.0) ? -min(x2, y2) : (((x > 0.0) ? x2 : 0.0) + ((y > 0.0) ? y2 : 0.0));
    return sign(d) * sqrt(abs(d)) / baba;
}

float sdCone(vec3 p, vec2 c, float h) {
    vec2 q = h * vec2(c.x, -c.y) / c.y;
    vec2 w = vec2(length(p.xz), p.y);
    vec2 a = w - q * clamp(dot(w, q) / dot(q, q), 0.0, 1.0);
    vec2 b = w - q * vec2(clamp(w.x / q.x, 0.0, 1.0), 1.0);
    float k = sign(q.y);
    float d = min(dot(a, a), dot(b, b));
    float s = max(k * (w.x * q.y - w.y * q.x), k * (w.y - q.y));
    return sqrt(d) * sign(s);
}

float sdCappedCone(vec3 p, float h, float r1, float r2) {
    vec2 q = vec2(length(p.xz), p.y);
    vec2 k1 = vec2(r2, h);
    vec2 k2 = vec2(r2 - r1, 2.0 * h);
    vec2 ca = vec2(q.x - min(q.x, (q.y < 0.0) ? r1 : r2), abs(q.y) - h);
    vec2 cb = q - k1 + k2 * clamp(dot(k1 - q, k2) / dot2(k2), 0.0, 1.0);
    float s = (cb.x < 0.0 && ca.y < 0.0) ? -1.0 : 1.0;
    return s * sqrt(min(dot2(ca), dot2(cb)));
}

float sdCappedCone(vec3 p, vec3 a, vec3 b, float ra, float rb) {
    float rba = rb - ra;
    float baba = dot(b - a, b - a);
    float papa = dot(p - a, p - a);
    float paba = dot(p - a, b - a) / baba;
    float x = sqrt(max(0.0, papa - paba * paba * baba));
    float cax = max(0.0, x - ((paba < 0.5) ? ra : rb));
    float cay = abs(paba - 0.5) - 0.5;
    float k = rba * rba + baba;
    float f = clamp((rba * (x - ra) + paba * baba) / k, 0.0, 1.0);
    float cbx = x - ra - f * rba;
    float cby = paba - f;
    float s = (cbx < 0.0 && cay < 0.0) ? -1.0 : 1.0;
    return s * sqrt(min(cax * cax + cay * cay * baba, cbx * cbx + cby * cby * baba));
}

float sdSolidAngle(vec3 pos, vec2 c, float ra) {
    vec2 p = vec2(length(pos.xz), pos.y);
    float l = length(p) - ra;
    float m = length(p - c * clamp(dot(p, c), 0.0, ra));
    return max(l, m * sign(c.y * p.x - c.x * p.y));
}

float sdOctahedron(vec3 p, float s) {
    p = abs(p);
    float m = p.x + p.y + p.z - s;
    vec3 q;
    if (3.0 * p.x < m) q = p.xyz;
    else if (3.0 * p.y < m) q = p.yzx;
    else if (3.0 * p.z < m) q = p.zxy;
    else return m * 0.57735027;
    float k = clamp(0.5 * (q.z - q.y + s), 0.0, s);
    return length(vec3(q.x, q.y - s + k, q.z - k));
}

float sdPyramid(vec3 p, float h) {
    float m2 = h * h + 0.25;
    p.xz = abs(p.xz);
    p.xz = (p.z > p.x) ? p.zx : p.xz;
    p.xz -= 0.5;
    vec3 q = vec3(p.z, h * p.y - 0.5 * p.x, h * p.x + 0.5 * p.y);
    float s = max(-q.x, 0.0);
    float t = clamp((q.y - 0.5 * p.z) / (m2 + 0.25), 0.0, 1.0);
    float a = m2 * (q.x + s) * (q.x + s) + q.y * q.y;
    float b = m2 * (q.x + 0.5 * t) * (q.x + 0.5 * t) + (q.y - m2 * t) * (q.y - m2 * t);
    float d2 = min(q.y, -q.x * m2 - q.y * 0.5) > 0.0 ? 0.0 : min(a, b);
    return sqrt((d2 + q.z * q.z) / m2) * sign(max(q.z, -p.y));
}

float sdRhombus(vec3 p, float la, float lb, float h, float ra) {
    p = abs(p);
    vec2 b = vec2(la, lb);
    float f = clamp((ndot(b, b - 2.0 * p.xz)) / dot(b, b), -1.0, 1.0);
    vec2 q = vec2(length(p.xz - 0.5 * b * vec2(1.0 - f, 1.0 + f)) * sign(p.x * b.y + p.z * b.x - b.x * b.y) - ra, p.y - h);
    return min(max(q.x, q.y), 0.0) + length(max(q, 0.0));
}

/* -------------------------------------------------------------------------- */
// Scene SDFs (Compile-time specialized per SCENE)

#if SCENE == SCENE_PRIMITIVES

vec2 sdf(vec3 p) {
    vec2 res = vec2(1e10, 0.0);
    res = opU(res, vec2(sdPlane(p, 0.0), 0.0));

    if (sdBox(p - vec3(0.0, 0.3, -1.0), vec3(0.35, 0.3, 2.5)) < res.x) {
        res = opU(res, vec2(sdBoundingBox(p - vec3(0.0, 0.25, 0.0), vec3(0.3, 0.25, 0.2), 0.025), 16.9));
        res = opU(res, vec2(sdTorus((p - vec3(0.0, 0.30, 1.0)).xzy, vec2(0.25, 0.05)), 25.0));
        res = opU(res, vec2(sdCone(p - vec3(0.0, 0.45, -1.0), vec2(0.6, 0.8), 0.45), 55.0));
        res = opU(res, vec2(sdCappedCone(p - vec3(0.0, 0.25, -2.0), 0.25, 0.25, 0.1), 13.67));
        res = opU(res, vec2(sdSolidAngle(p - vec3(0.0, 0.00, -3.0), vec2(3.0, 4.0) / 5.0, 0.4), 49.13));
    }

    if (sdBox(p - vec3(1.0, 0.3, -1.0), vec3(0.35, 0.3, 2.5)) < res.x) {
        res = opU(res, vec2(sdCappedTorus((p - vec3(1.0, 0.30, 1.0)) * vec3(1.0, -1.0, 1.0),
                                          vec2(0.866025, -0.5), 0.25, 0.05), 8.5));
        res = opU(res, vec2(sdBox(p - vec3(1.0, 0.25, 0.0), vec3(0.3, 0.25, 0.1)), 3.0));
        res = opU(res, vec2(sdCapsule(p - vec3(1.0, 0.00, -1.0), vec3(-0.1, 0.1, -0.1),
                                      vec3(0.2, 0.4, 0.2), 0.1), 31.9));
        res = opU(res, vec2(sdCylinder(p - vec3(1.0, 0.25, -2.0), vec2(0.15, 0.25)), 8.0));
        res = opU(res, vec2(sdHexPrism(p - vec3(1.0, 0.2, -3.0), vec2(0.2, 0.05)), 18.4));
    }

    if (sdBox(p - vec3(-1.0, 0.35, -1.0), vec3(0.35, 0.35, 2.5)) < res.x) {
        res = opU(res, vec2(sdPyramid(p - vec3(-1.0, -0.6, -3.0), 1.0), 13.56));
        res = opU(res, vec2(sdOctahedron(p - vec3(-1.0, 0.15, -2.0), 0.35), 23.56));
        res = opU(res, vec2(sdTriPrism(p - vec3(-1.0, 0.15, -1.0), vec2(0.3, 0.05)), 43.5));
        res = opU(res, vec2(sdEllipsoid(p - vec3(-1.0, 0.25, 0.0), vec3(0.2, 0.25, 0.05)), 43.17));
        res = opU(res, vec2(sdRhombus((p - vec3(-1.0, 0.34, 1.0)).xzy, 0.15, 0.25, 0.04, 0.08), 17.0));
    }

    if (sdBox(p - vec3(2.0, 0.3, -1.0), vec3(0.35, 0.3, 2.5)) < res.x) {
        res = opU(res, vec2(sdOctogonPrism(p - vec3(2.0, 0.2, -3.0), 0.2, 0.05), 51.8));
        res = opU(res, vec2(sdCylinder(p - vec3(2.0, 0.15, -2.0), vec3(0.1, -0.1, 0.0),
                                       vec3(-0.2, 0.35, 0.1), 0.08), 31.2));
        res = opU(res, vec2(sdCappedCone(p - vec3(2.0, 0.10, -1.0), vec3(0.1, 0.0, 0.0),
                                         vec3(-0.2, 0.40, 0.1), 0.15, 0.05), 46.1));
        res = opU(res, vec2(sdRoundCone(p - vec3(2.0, 0.15, 0.0), vec3(0.1, 0.0, 0.0),
                                        vec3(-0.1, 0.35, 0.1), 0.15, 0.05), 51.7));
        res = opU(res, vec2(sdRoundCone(p - vec3(2.0, 0.20, 1.0), 0.2, 0.1, 0.3), 37.0));
    }

    return res;
}

vec2 sdf_opaque(vec3 p) { return sdf(p); }
vec2 querySDFMask(vec3 p, uint skipMask) {
    return (skipMask != 0u) ? sdf_opaque(p) : sdf(p);
}

vec2 queryPassingMask(vec3 p, uint passMask) {
    return vec2(1e10, -1.0);
}

#elif SCENE == SCENE_TRANSPARENCY

#define ID_FLOOR               0.0
#define ID_OPAQUE_RED_SPHERE   15.0
#define ID_OPAQUE_GOLD_TORUS   25.0
#define ID_OPAQUE_BLUE_BOX     35.0
#define ID_TRANSPARENT_SPHERE  101.0
#define ID_TRANSPARENT_BOX     102.0

vec2 sdf_opaque(vec3 p) {
    vec2 res = vec2(1e10, 0.0);
    res = opU(res, vec2(sdPlane(p, 0.0), ID_FLOOR));
    res = opU(res, vec2(sdSphere(p - vec3(-0.55, 0.42, 0.85), 0.35), ID_OPAQUE_RED_SPHERE));
    res = opU(res, vec2(sdTorus((p - vec3(0.55, 0.40, 0.85)).xzy, vec2(0.28, 0.08)), ID_OPAQUE_GOLD_TORUS));
    res = opU(res, vec2(sdBox(p - vec3(0.0, 0.55, 1.05), vec3(0.18, 0.55, 0.18)), ID_OPAQUE_BLUE_BOX));
    return res;
}

vec2 sdf_trans1(vec3 p) {
    return vec2(sdBox(p - vec3(-0.55, 0.40, 0.0), vec3(0.25, 0.38, 0.25)), ID_TRANSPARENT_BOX);
}

vec2 sdf_trans2(vec3 p) {
    return vec2(sdSphere(p - vec3(0.55, 0.42, 0.0), 0.38), ID_TRANSPARENT_SPHERE);
}

vec2 querySDFMask(vec3 p, uint skipMask) {
    vec2 res = sdf_opaque(p);
    if ((skipMask & (1u << 2u)) == 0u) res = opU(res, sdf_trans1(p));
    if ((skipMask & (1u << 1u)) == 0u) res = opU(res, sdf_trans2(p));
    return res;
}

vec2 queryPassingMask(vec3 p, uint passMask) {
    vec2 res = vec2(1e10, -1.0);
    if ((passMask & (1u << 2u)) != 0u) res = opU(res, sdf_trans1(p));
    if ((passMask & (1u << 1u)) != 0u) res = opU(res, sdf_trans2(p));
    return res;
}

vec2 sdf(vec3 p) {
    return querySDFMask(p, 0u);
}

#elif SCENE == SCENE_TRANSPARENCY_LAYERS

#define ID_FLOOR               0.0
#define ID_OPAQUE_RED_SPHERE   15.0
#define ID_OPAQUE_GOLD_TORUS   25.0
#define ID_OPAQUE_BLUE_BOX     35.0
#define ID_TRANSPARENT_SPHERE  101.0
#define ID_TRANSPARENT_BOX     102.0

vec2 sdf_opaque(vec3 p) {
    vec2 res = vec2(1e10, 0.0);
    res = opU(res, vec2(sdPlane(p, 0.0), ID_FLOOR));
    res = opU(res, vec2(sdSphere(p - vec3(-0.42, 0.42, 1.15), 0.35), ID_OPAQUE_RED_SPHERE));
    res = opU(res, vec2(sdTorus((p - vec3(0.0, 0.42, 1.15)).xzy, vec2(0.28, 0.09)), ID_OPAQUE_GOLD_TORUS));
    res = opU(res, vec2(sdBox(p - vec3(0.45, 0.52, 1.15), vec3(0.18, 0.52, 0.18)), ID_OPAQUE_BLUE_BOX));
    return res;
}

vec2 sdf_trans1(vec3 p) {
    return vec2(sdBox(p - vec3(-0.20, 0.40, -0.05), vec3(0.35, 0.38, 0.08)), ID_TRANSPARENT_BOX);
}

vec2 sdf_trans2(vec3 p) {
    return vec2(sdSphere(p - vec3(0.20, 0.42, 0.45), 0.38), ID_TRANSPARENT_SPHERE);
}

vec2 querySDFMask(vec3 p, uint skipMask) {
    vec2 res = sdf_opaque(p);
    if ((skipMask & (1u << 2u)) == 0u) res = opU(res, sdf_trans1(p));
    if ((skipMask & (1u << 1u)) == 0u) res = opU(res, sdf_trans2(p));
    return res;
}

vec2 queryPassingMask(vec3 p, uint passMask) {
    vec2 res = vec2(1e10, -1.0);
    if ((passMask & (1u << 2u)) != 0u) res = opU(res, sdf_trans1(p));
    if ((passMask & (1u << 1u)) != 0u) res = opU(res, sdf_trans2(p));
    return res;
}

vec2 sdf(vec3 p) {
    return querySDFMask(p, 0u);
}

#elif SCENE == SCENE_TRANSPARENCY_ROW

#define ID_FLOOR               0.0
#define ID_OPAQUE_RED_SPHERE   15.0
#define ID_OPAQUE_GOLD_TORUS   25.0
#define ID_OPAQUE_BLUE_BOX     35.0
#define ID_TRANSPARENT_SPHERE  101.0
#define ID_TRANSPARENT_BOX     102.0
#define ID_TRANSPARENT_MAGENTA 103.0

vec2 sdf_opaque(vec3 p) {
    vec2 res = vec2(1e10, 0.0);
    res = opU(res, vec2(sdPlane(p, 0.0), ID_FLOOR));
    res = opU(res, vec2(sdTorus((p - vec3(0.0, 0.42, 1.55)).xzy, vec2(0.28, 0.09)), ID_OPAQUE_GOLD_TORUS));
    res = opU(res, vec2(sdSphere(p - vec3(-0.65, 0.42, 1.55), 0.35), ID_OPAQUE_RED_SPHERE));
    res = opU(res, vec2(sdBox(p - vec3(0.65, 0.52, 1.55), vec3(0.18, 0.52, 0.18)), ID_OPAQUE_BLUE_BOX));
    return res;
}

vec2 sdf_trans1(vec3 p) {
    return vec2(sdBox(p - vec3(0.0, 0.40, -0.30), vec3(0.38, 0.38, 0.08)), ID_TRANSPARENT_BOX);
}

vec2 sdf_trans2(vec3 p) {
    return vec2(sdSphere(p - vec3(0.0, 0.42, 0.30), 0.36), ID_TRANSPARENT_SPHERE);
}

vec2 sdf_trans3(vec3 p) {
    // True half-height = 0.36 + 0.05 = 0.41 so the base rests flush on Y = 0.00
    return vec2(sdRoundBox(p - vec3(0.0, 0.41, 0.90), vec3(0.35, 0.36, 0.08), 0.05), ID_TRANSPARENT_MAGENTA);
}

vec2 querySDFMask(vec3 p, uint skipMask) {
    vec2 res = sdf_opaque(p);
    if ((skipMask & (1u << 2u)) == 0u && u_show_trans_1) res = opU(res, sdf_trans1(p));
    if ((skipMask & (1u << 1u)) == 0u && u_show_trans_2) res = opU(res, sdf_trans2(p));
    if ((skipMask & (1u << 3u)) == 0u && u_show_trans_3) res = opU(res, sdf_trans3(p));
    return res;
}

vec2 queryPassingMask(vec3 p, uint passMask) {
    vec2 res = vec2(1e10, -1.0);
    if ((passMask & (1u << 2u)) != 0u && u_show_trans_1) res = opU(res, sdf_trans1(p));
    if ((passMask & (1u << 1u)) != 0u && u_show_trans_2) res = opU(res, sdf_trans2(p));
    if ((passMask & (1u << 3u)) != 0u && u_show_trans_3) res = opU(res, sdf_trans3(p));
    return res;
}

vec2 sdf(vec3 p) {
    return querySDFMask(p, 0u);
}

#elif SCENE == SCENE_TRANSPARENCY_9LAYERS

#define ID_FLOOR             0.0
#define ID_OPAQUE_RED_SPHERE 15.0
#define ID_OPAQUE_GOLD_TORUS 25.0
#define ID_OPAQUE_BLUE_BOX   35.0

vec2 sdf_opaque(vec3 p) {
    vec2 res = vec2(1e10, 0.0);
    res = opU(res, vec2(sdPlane(p, 0.0), ID_FLOOR));
    res = opU(res, vec2(sdTorus((p - vec3(0.0, 0.42, 2.35)).xzy, vec2(0.28, 0.09)), ID_OPAQUE_GOLD_TORUS));
    res = opU(res, vec2(sdSphere(p - vec3(-0.70, 0.42, 2.35), 0.35), ID_OPAQUE_RED_SPHERE));
    res = opU(res, vec2(sdBox(p - vec3(0.70, 0.52, 2.35), vec3(0.18, 0.52, 0.18)), ID_OPAQUE_BLUE_BOX));
    return res;
}

vec2 evalTransLayer9(vec3 p, int idx) {
    float z = -1.20 + 0.35 * float(idx - 1);
    float id = 100.0 + float(idx);
    if (idx == 1) return vec2(sdRoundBox(p - vec3(-0.08, 0.41, z), vec3(0.40, 0.36, 0.04), 0.04), id);
    if (idx == 2) return vec2(sdBox(p - vec3(0.06, 0.40, z), vec3(0.38, 0.38, 0.04)), id);
    if (idx == 3) return vec2(sdSphere(p - vec3(-0.04, 0.42, z), 0.36), id);
    if (idx == 4) return vec2(sdRoundBox(p - vec3(0.08, 0.41, z), vec3(0.37, 0.35, 0.04), 0.04), id);
    if (idx == 5) return vec2(sdBox(p - vec3(-0.06, 0.40, z), vec3(0.39, 0.37, 0.04)), id);
    if (idx == 6) return vec2(sdSphere(p - vec3(0.04, 0.42, z), 0.37), id);
    if (idx == 7) return vec2(sdRoundBox(p - vec3(-0.08, 0.41, z), vec3(0.38, 0.36, 0.04), 0.04), id);
    if (idx == 8) return vec2(sdBox(p - vec3(0.06, 0.40, z), vec3(0.37, 0.38, 0.04)), id);
    return vec2(sdSphere(p - vec3(0.00, 0.42, z), 0.38), id);
}

vec2 querySDFMask(vec3 p, uint skipMask) {
    vec2 res = sdf_opaque(p);
    for (int idx = 1; idx <= 9; idx++) {
        if ((skipMask & (1u << uint(idx))) == 0u) {
            res = opU(res, evalTransLayer9(p, idx));
        }
    }
    return res;
}

vec2 queryPassingMask(vec3 p, uint passMask) {
    vec2 res = vec2(1e10, -1.0);
    for (int idx = 1; idx <= 9; idx++) {
        if ((passMask & (1u << uint(idx))) != 0u) {
            res = opU(res, evalTransLayer9(p, idx));
        }
    }
    return res;
}

vec2 sdf(vec3 p) {
    return querySDFMask(p, 0u);
}

#elif SCENE == SCENE_SPONZA

float vmax(vec3 v) { return max(max(v.x, v.y), v.z); }
float fBox(vec3 p, vec3 b) {
    vec3 d = abs(p) - b;
    return length(max(d, vec3(0.0))) + vmax(min(d, vec3(0.0)));
}
float domainRepeat1D(float p, float size) {
    return mod(abs(p) + size * 0.5, size) - size * 0.5;
}
vec2 pModPolar(vec2 p, float repetitions) {
    float angle = 2.0 * 3.1415 / repetitions;
    float a = atan(p.y, p.x) + angle / 2.0;
    float r = length(p);
    a = mod(a, angle) - angle / 2.0;
    return vec2(cos(a), sin(a)) * r;
}
float fCylinder(vec3 p, float r, float height) {
    float d = length(p.xz) - r;
    return max(d, abs(p.y) - height);
}
vec3 rdZ(vec3 p) { return vec3(-p.y, p.x, p.z); }

vec2 sdf(vec3 p) {
    if (13.75 < p.y)
        return vec2(1.0, 0.0);

    p.y -= 2.0;
    vec3 a0 = p;
    a0.xz = abs(a0.xz) * vec2(-1.0, 1.0);
    vec3 a1 = a0 - vec3(6.24, 0.0, 2.5);
    a1.xz = pModPolar(a1.xz, 4.0);
    float d1 = -(a1 - vec3(11.49, 0.0, 0.0)).x;
    vec3 a2 = a1 - vec3(11.02, 2.15, 7.28);
    a2.z = domainRepeat1D(a2.z, 2.0);
    float d3 = fBox(a2 - vec3(-2.64, 5.05, 0.0), vec3(0.5, 0.5, 0.228));
    d3 = min(d3, fBox(a2 - vec3(-2.275, 5.05, 0.0), vec3(0.383, 0.383, 0.175)));
    d3 = min(d3, fBox(a2 - vec3(-2.64, 6.97, 0.0), vec3(0.5, 0.283, 0.111)));
    float d2 = max(-d3, fBox(a2 - vec3(-1.28, 6.38, 0.287), vec3(1.5, 1.893, 6.673)));
    vec3 a4 = a1 - vec3(9.18, -4.5, -0.032);
    a4.y = domainRepeat1D(a4.y, 4.5);
    vec3 a5 = vec3(a4.x, a4.y, domainRepeat1D(a4.z, 2.5));
    vec3 a6 = vec3(-a5.x, a5.y, a5.z);
    vec3 a8 = rdZ(a6 - vec3(0.05, -0.62, 0.0));
    float d8 = (fCylinder(a8, 1.398, 1.361) * 0.75);
    d8 = max(-d8, (fCylinder(a8 - vec3(0.0, 0.152, 0.0), 1.434, 0.531) * 0.75));
    float d7 = max(d8, fBox(a6 - vec3(0.786, 0.46, 0.0), vec3(0.523, 0.747, 1.415)));
    float d9 = fBox(a6 - vec3(0.47, 1.953, 0.0), vec3(0.5, 0.075, 1.5));
    d9 = min(d9, fBox(a6 - vec3(0.58, 2.2, 0.0), vec3(0.5, 0.1, 1.5)));
    d9 = min(d9, fBox(a6 - vec3(-0.45, -2.3, 0.0), vec3(1.5, 0.1, 1.5)));
    vec3 a10 = a6 - vec3(0.463, -0.51, 1.179);
    a10.z = domainRepeat1D(a10.z, 2.35);
    float d10 = fBox(a10, vec3(0.24, 0.033, 0.24));
    d10 = min(d10, fBox(a10 - vec3(0.0, -0.093, 0.0), vec3(0.24, 0.033, 0.24)));
    d10 = min(d10, fBox(a10 - vec3(-2.8, -0.03, 0.0), vec3(0.25, 0.075, 0.25)));
    vec3 a11 = vec3(a10.y, pModPolar(a10.xz, 8.0)).yxz;
    float d11 = fBox(a11 - vec3(0.002, -1.07, 0.0), vec3(0.17, 1.053, 0.424));
    vec3 a12 = a6 - vec3(-1.03, -0.518, 0.0);
    vec3 a13 = rdZ(a12);
    float d13 = fCylinder(vec3(a13.x, -a13.z, a13.y), 1.225, 3.0);
    d13 = min(d13, fCylinder(a13, 1.094, 2.061));
    float d12 = max(-d13, fBox(a12 - vec3(0.12, 1.27, 0.0), vec3(1.5, 1.355, 1.551)));
    vec3 a14 = a6 - vec3(0.463, 1.57, 1.61);
    float d14 = fCylinder(vec3(a14.y, -a14.x, a14.z) - vec3(-0.19, -0.13, -1.08), 0.105, 0.046);
    vec3 polePos = vec3(-a14.y, a14.x, a14.z) - vec3(0.042, 0.596, -1.08);
    polePos.xy += 0.3428 * vec2(polePos.y, -polePos.x);
    d14 = min(d14, fCylinder(polePos, 0.025, 0.582));
    float dout = min(min(min(d1, d2), min(min(d7, min(min(d9, min(d10, d11)), d12)), d14)), (a0 - vec3(0.0, -2.0, 0.0)).y);

    return vec2(dout, 4.3);
}

vec2 sdf_opaque(vec3 p) { return sdf(p); }
vec2 querySDFMask(vec3 p, uint skipMask) {
    return (skipMask != 0u) ? sdf_opaque(p) : sdf(p);
}

vec2 queryPassingMask(vec3 p, uint passMask) {
    return vec2(1e10, -1.0);
}

#elif SCENE == SCENE_GRID_BOX

vec2 sdf(vec3 p) {
    vec2 res = vec2(1e10, 0.0);
    res = opU(res, vec2(sdPlane(p, 0.0), 0.0));
    vec3 pr = opRep(p, GRID);
    vec3 pi = opRepInd(p, GRID);
    float r = rand2(pi.xz);
    res = opU(res, vec2(sdRoundBox(pr, vec3(0.35 * GRID.x, 0.15 + 0.2 * r * r * r, 0.35 * GRID.z), 0.00), 100.0 * r));
    return res;
}

vec2 sdf_opaque(vec3 p) { return sdf(p); }
vec2 querySDFMask(vec3 p, uint skipMask) {
    return (skipMask != 0u) ? sdf_opaque(p) : sdf(p);
}

vec2 queryPassingMask(vec3 p, uint passMask) {
    return vec2(1e10, -1.0);
}

#endif

/* -------------------------------------------------------------------------- */
// Normals & Curvature (using u_zero loop trick to avoid 4x-6x AST expansion)

vec3 calcNormalH(vec3 pos, float h) {
    vec3 n = vec3(0.0);
    for (int i = min(u_zero, 0); i < 4; i++) {
        vec3 e = 0.5773 * (2.0 * vec3((((i + 3) >> 1) & 1), ((i >> 1) & 1), (i & 1)) - 1.0);
        n += e * sdf(pos + h * e).x;
    }
    return (dot(n, n) > 1e-20) ? normalize(n) : vec3(0.0, 1.0, 0.0);
}

vec3 calcNormal(vec3 pos) {
    return calcNormalH(pos, NORMAL_IMPL_EPS);
}

vec4 calcNormalH4(vec3 pos, float h) {
    float h0 = sdf(pos).x;
    vec3 grad = vec3(0.0);
    float laplacian = -6.0 * h0;
    for (int i = min(u_zero, 0); i < 6; i++) {
        int axis = i >> 1;
        float sgn = ((i & 1) == 0) ? 1.0 : -1.0;
        vec3 dir = vec3(float(axis == 0), float(axis == 1), float(axis == 2)) * sgn;
        float d = sdf(pos + dir * h).x;
        grad += dir * d;
        laplacian += d;
    }
    return (dot(grad, grad) > 1e-20) ? vec4(normalize(grad), laplacian) : vec4(0.0, 1.0, 0.0, 0.0);
}

/* -------------------------------------------------------------------------- */
// Shading (shading.cginc)

float getSampleAlpha(float id) {
    if (!ctssTranspIsEnabled())
        return 1.0;
#if SCENE == SCENE_TRANSPARENCY_9LAYERS
    if (id >= 100.5 && id <= 109.5)
        return 0.15;
#else
    if (abs(id - 101.0) < 0.1)
        return clamp(u_transparent_alpha_1, 0.05, 0.95);
    if (abs(id - 102.0) < 0.1)
        return clamp(u_transparent_alpha_2, 0.05, 0.95);
    if (abs(id - 103.0) < 0.1)
        return clamp(u_transparent_alpha_3, 0.05, 0.95);
#endif
    return 1.0;
}

bool isTransparentSample(float id) {
    return ctssTranspIsEnabled() && (id >= 100.0 && id <= 131.0);
}

int transLayerIdx(float id) {
    return clamp(int(round(id - 100.0)), 0, 31);
}

uint transLayerBit(float id) {
    return 1u << uint(transLayerIdx(id));
}

vec3 code2color(float m) {
    if (abs(m - 15.0) < 0.1) return vec3(0.95, 0.15, 0.15);
    if (abs(m - 25.0) < 0.1) return vec3(0.95, 0.75, 0.12);
    if (abs(m - 35.0) < 0.1) return vec3(0.15, 0.40, 0.95);
    if (abs(m - 101.0) < 0.1) return vec3(0.18, 0.82, 0.95);
    if (abs(m - 102.0) < 0.1) return vec3(0.95, 0.55, 0.18);
    if (abs(m - 103.0) < 0.1) return vec3(0.95, 0.20, 0.75);
    if (abs(m - 104.0) < 0.1) return vec3(0.20, 0.90, 0.45);
    if (abs(m - 105.0) < 0.1) return vec3(0.60, 0.30, 0.95);
    if (abs(m - 106.0) < 0.1) return vec3(0.98, 0.40, 0.35);
    if (abs(m - 107.0) < 0.1) return vec3(0.25, 0.60, 0.98);
    if (abs(m - 108.0) < 0.1) return vec3(0.65, 0.95, 0.25);
    if (abs(m - 109.0) < 0.1) return vec3(0.98, 0.80, 0.25);
    return 0.2 + 0.2 * sin(m * 2.0 + vec3(0.0, 1.0, 2.0));
}

vec3 transparentShadowFilter(float id, float penumbra) {
    float alpha = getSampleAlpha(id);
    vec3 atten = mix(vec3(1.0), code2color(id), sqrt(alpha)) * (1.0 - alpha);
    return mix(atten, vec3(1.0), penumbra);
}

vec3 calcSoftshadowOpaque(vec3 ro, vec3 rd, float mint, float tmax, int shadowSteps, float minShadowStep, float maxShadowStep) {
    float res = 1.0;
    float t = mint;
    for (int i = min(u_zero, 0); i < shadowSteps; i++) {
        vec3 p = ro + rd * t;
        float h = sdf(p).x;
        float s = clamp(8.0 * h / t, 0.0, 1.0);
        res = min(res, s * s * (3.0 - 2.0 * s));

        #ifdef GRID_TRACE
        float d2cell = abs(sd2dBox(opRep(p, GRID).xz, 0.5 * GRID.xz));
        t += clamp(sign(h) * min(max(d2cell, 0.01), abs(h)), minShadowStep, maxShadowStep);
        #else
        t += clamp(h, minShadowStep, maxShadowStep);
        #endif

        if (res < 0.004 || t > tmax) break;
    }
    return vec3(clamp(res, 0.0, 1.0));
}

vec3 calcSoftshadowTranslucent(vec3 ro, vec3 rd, float mint, float tmax, float selfId, int shadowMode,
                               int shadowSteps, float minShadowStep, float maxShadowStep) {
    float opaqueRes = 1.0;
    float transPen[12];
    for (int k = 0; k < 12; k++) transPen[k] = 1.0;
    uint touchedMask = 0u;
    uint skipMask = isTransparentSample(selfId) ? transLayerBit(selfId) : 0u;

    float t = mint;
    for (int i = min(u_zero, 0); i < shadowSteps; i++) {
        vec3 p = ro + rd * t;
        vec2 h = querySDFMask(p, skipMask);
        float s = clamp(8.0 * h.x / t, 0.0, 1.0);
        float penumbra = s * s * (3.0 - 2.0 * s);

        if (isTransparentSample(h.y)) {
            int idx = transLayerIdx(h.y);
            if (idx >= 1 && idx <= 11) {
                uint bit = 1u << uint(idx);
                transPen[idx] = min(transPen[idx], penumbra);
                touchedMask |= bit;
                if (h.x <= 0.0) {
                    skipMask |= bit;
                    continue;
                }
            } else {
                skipMask = 0xFFFFFFFFu;
                t += minShadowStep;
                continue;
            }
        } else {
            opaqueRes = min(opaqueRes, penumbra);
            if (opaqueRes < 0.004) break;
        }

        #ifdef GRID_TRACE
        float d2cell = abs(sd2dBox(opRep(p, GRID).xz, 0.5 * GRID.xz));
        t += clamp(sign(h.x) * min(max(d2cell, 0.01), abs(h.x)), minShadowStep, maxShadowStep);
        #else
        t += clamp(h.x, minShadowStep, maxShadowStep);
        #endif

        if (t > tmax) break;
    }

    vec3 totalTrans = vec3(opaqueRes);
    uint tmp = touchedMask;
    while (tmp != 0u) {
        int idx = findLSB(tmp);
        tmp &= ~(1u << uint(idx));
        float id = 100.0 + float(idx);
        if (shadowMode == SHADOW_TRANSLUCENT_COLOR) {
            totalTrans *= transparentShadowFilter(id, transPen[idx]);
        } else {
            float alpha = getSampleAlpha(id);
            totalTrans *= mix(1.0 - alpha, 1.0, transPen[idx]);
        }
    }
    return clamp(totalTrans, 0.0, 1.0);
}

vec3 calcSoftshadow(vec3 ro, vec3 rd, float mint, float tmax, float selfId) {
    int shadowSteps = u_hq_screenshot ? 192 : MAX_SHADOW_STEPS;
    float minShadowStep = u_hq_screenshot ? 0.002 : MIN_SHADOW_STEP_SIZE;
    float maxShadowStep = u_hq_screenshot ? 0.05 : MAX_SHADOW_STEP_SIZE;

#if CTSS_ISOLATED_VARIANT && (CTSS_CFG_USE_TRANSP == 0 || CTSS_CFG_SHADOW == SHADOW_OPAQUE)
    return calcSoftshadowOpaque(ro, rd, mint, tmax, shadowSteps, minShadowStep, maxShadowStep);
#elif CTSS_ISOLATED_VARIANT
    return calcSoftshadowTranslucent(ro, rd, mint, tmax, selfId, CTSS_CFG_SHADOW, shadowSteps, minShadowStep, maxShadowStep);
#else
    if (!ctssTranspIsEnabled() || ctssShadowMode() == SHADOW_OPAQUE) {
        return calcSoftshadowOpaque(ro, rd, mint, tmax, shadowSteps, minShadowStep, maxShadowStep);
    }
    return calcSoftshadowTranslucent(ro, rd, mint, tmax, selfId, ctssShadowMode(), shadowSteps, minShadowStep, maxShadowStep);
#endif
}

float calcAO(vec3 pos, vec3 nor) {
    float occ = 0.0;
    float sca = 1.0;
#if !CTSS_ISOLATED_VARIANT || (CTSS_CFG_USE_TRANSP != 0 && CTSS_CFG_SHADOW != SHADOW_OPAQUE)
    bool useTranspAO = ctssTranspIsEnabled() && (ctssShadowMode() != SHADOW_OPAQUE);
#else
    bool useTranspAO = false;
#endif
    for (int i = min(u_zero, 0); i < 5; i++) {
        float h = 0.01 + 0.12 * float(i) / 4.0;
        vec2 res = sdf(pos + h * nor);
        float aoAlpha = useTranspAO ? getSampleAlpha(res.y) : 1.0;
        occ += (h - res.x) * sca * aoAlpha;
        sca *= 0.95;
        if (occ > 0.35) break;
    }
    return clamp(1.0 - 3.0 * occ, 0.0, 1.0) * (0.5 + 0.5 * nor.y);
}

float checkersGradBox(vec2 p, vec2 dpdx, vec2 dpdy) {
    vec2 w = abs(dpdx) + abs(dpdy) + 0.001;
    vec2 i = 2.0 * (abs(fract((p - 0.5 * w) * 0.5) - 0.5) - abs(fract((p + 0.5 * w) * 0.5) - 0.5)) / w;
    return mix(0.5 - 0.5 * i.x * i.y, 1.0, 1.0 - CHECKERBOX_INTENSITY);
}

vec3 shadedColor(vec3 ro, vec3 rd, vec3 rdx, vec3 rdy, float m, vec3 pos, vec3 nor) {
    if (m < -0.5)
        return vec3(0.0);

    vec3 col = code2color(m);
    float ks = (m >= 100.0) ? 2.5 : clamp(m / 10.0, 0.0, 1.0);

    #ifdef USE_CHECKERBOARD
    if (m < 1.5) {
        nor = vec3(0.0, 1.0, 0.0);
        vec3 dpdx = ro.y * (rd / rd.y - rdx / rdx.y);
        vec3 dpdy = ro.y * (rd / rd.y - rdy / rdy.y);
        col = vec3(checkersGradBox(3.0 * pos.xz, 3.0 * dpdx.xz, 3.0 * dpdy.xz));
        col = 0.1 + col * 0.05;
        ks = 1.0;
    }
    #endif

    float occ = calcAO(pos, nor);
    vec3 lin = vec3(0.0);

    // Sun
    {
        vec3 lig = SUN_DIR;
        vec3 hal = normalize(lig - rd);
        float ndl = clamp(dot(nor, lig), 0.0, 1.0);
        vec3 dif = vec3(ndl);
        if (ndl > 0.0001)
            dif *= calcSoftshadow(pos, lig, MIN_SHADOW_TRACE_T, MAX_SHADOW_TRACE_T, m);
        vec3 spe = vec3(pow(clamp(dot(nor, hal), 0.0, 1.0), 16.0));
        spe *= dif;
        spe *= 0.04 + 0.96 * pow(clamp(1.0 - dot(hal, lig), 0.0, 1.0), 5.0);
        lin += col * 2.20 * dif * SUN_COLOR;
        lin += 5.00 * spe * SUN_COLOR * ks;
    }

    // Sky
    {
        vec3 ref = reflect(rd, nor);
        float dif = sqrt(clamp(0.5 + 0.5 * nor.y, 0.0, 1.0));
        dif *= occ;
        vec3 spe = vec3(smoothstep(-0.2, 0.2, ref.y));
        spe *= dif;
        spe *= 0.04 + 0.96 * pow(clamp(1.0 + dot(nor, rd), 0.0, 1.0), 5.0);
        spe *= mix(SKY_COLOR.x * calcSoftshadow(pos, ref, 0.005, MAX_SHADOW_TRACE_T, m), vec3(1.0), 0.1);
        lin += col * 0.60 * dif * SKY_COLOR;
        lin += 1.0 * spe * SKY_COLOR * ks;
    }

    // Back
    {
        float dif = clamp(dot(nor, normalize(vec3(0.5, 0.0, 0.6))), 0.0, 1.0) * clamp(1.0 - pos.y, 0.0, 1.0);
        dif *= occ;
        lin += col * 0.6 * dif * vec3(0.25, 0.25, 0.25);
    }

    // SSS
    {
        float dif = pow(clamp(1.0 + dot(nor, rd), 0.0, 1.0), 2.0);
        dif *= occ;
        lin += col * 0.55 * dif;
    }

    col = lin;

    // Fog
    float depth = length(ro - pos);
    float tf = clamp(depth - FOG_START_DISTANCE, 0.0, depth);
    col = mix(col, FOG_COLOR, 1.0 - exp(-FOG_FALLOFF * tf * tf * tf));

    return col;
}

/* -------------------------------------------------------------------------- */
// CTSS Visibility Masks & SER (render.cginc)

#define TWO_OVER_FIVE_MINUS_ONE   (2.0 / 5.0 - 1.0)
#define FOUR_OVER_FIVE_MINUS_ONE  (4.0 / 5.0 - 1.0)
#define SIX_OVER_FIVE_MINUS_ONE   (6.0 / 5.0 - 1.0)
#define EIGHT_OVER_FIVE_MINUS_ONE (8.0 / 5.0 - 1.0)
#define TEN_OVER_FIVE_MINUS_ONE   (10.0 / 5.0 - 1.0)
#define VISMASK_MIN_NORMAL        0.001

int getVisibilityMask(float coneOcclusion, vec2 nor) {
    vec2 n = normalize(vec2(
        clamp(abs(nor.x), VISMASK_MIN_NORMAL, 1.0) * (nor.x < 0.0 ? -1.0 : 1.0),
        clamp(abs(nor.y), VISMASK_MIN_NORMAL, 1.0) * (nor.y < 0.0 ? -1.0 : 1.0)
    ));

    float h = -(1.0 - 2.0 * coneOcclusion);
    float a = -n.x / n.y;
    float b = h * (n.y * n.y + n.x * n.x) / n.y;
    float t = 0.5 / a;

    float vis0 = clamp((-1.0 - b) * t + 0.5, 0.0, 1.0);
    float vis1 = clamp((TWO_OVER_FIVE_MINUS_ONE - b) * t + 0.5, 0.0, 1.0);
    float vis2 = clamp((FOUR_OVER_FIVE_MINUS_ONE - b) * t + 0.5, 0.0, 1.0);
    float vis3 = clamp((SIX_OVER_FIVE_MINUS_ONE - b) * t + 0.5, 0.0, 1.0);
    float vis4 = clamp((EIGHT_OVER_FIVE_MINUS_ONE - b) * t + 0.5, 0.0, 1.0);
    float vis5 = clamp((TEN_OVER_FIVE_MINUS_ONE - b) * t + 0.5, 0.0, 1.0);

    float vis_r = (0.0 < n.x) ? -1.0 : 0.0;
    int s0 = int(6.0 * (vis0 + vis_r));
    int s1 = int(6.0 * (vis1 + vis_r));
    int s2 = int(6.0 * (vis2 + vis_r));
    int s3 = int(6.0 * (vis3 + vis_r));
    int s4 = int(6.0 * (vis4 + vis_r));
    int s5 = int(6.0 * (vis5 + vis_r));

    int mask4 = 0x1E;
    int mask6 = 0x3F;
    int mask_int = 0;

    #define SHIFT(x, n) ((0 <= (n)) ? ((x) << (n)) : ((x) >> (-(n))))
    mask_int |= (SHIFT(mask6, s0) & mask4) << 27;
    mask_int |= (SHIFT(mask6, s1) & mask6) << 22;
    mask_int |= (SHIFT(mask6, s2) & mask6) << 16;
    mask_int |= (SHIFT(mask6, s3) & mask6) << 10;
    mask_int |= (SHIFT(mask6, s4) & mask6) << 4;
    mask_int |= (SHIFT(mask6, s5) & mask4) >> 1;
    #undef SHIFT

    return mask_int;
}

float resolve_primary_edge_visibility(vec3 n1, vec3 n2, float h1, float h2, vec3 rd, vec3 searchDir, float coneRadius) {
    float np1rd = dot(-rd, n1);
    float np2rd = dot(-rd, n2);
    float np1sd = dot(searchDir, n1);
    float np2sd = dot(searchDir, n2);

    vec2 n1p = vec2(np1sd, np1rd);
    vec2 n2p = vec2(np2sd, np2rd);

    vec2 p1 = -h1 * n1p;
    vec2 p2 = vec2(coneRadius, 0.0) - h2 * n2p;

    n1p = normalize(n1p);
    n2p = normalize(n2p);

    if (abs(n1p.y) < 1e-5 || abs(n2p.y) < 1e-5)
        return 0.5;

    float a1 = -n1p.x / n1p.y;
    float b1 = p1.y - a1 * p1.x;
    float a2 = -n2p.x / n2p.y;
    float b2 = p2.y - a2 * p2.x;

    float denom = a2 - a1;
    if (abs(denom) < 1e-5)
        return 0.5;

    float xi = (b1 - b2) / denom;
    return (clamp(xi, -coneRadius, coneRadius) / coneRadius + 1.0) / 2.0;
}

struct SampleCTSS {
    vec3 position;
    float t_in;
    float t_out;
    float t_s;
    float id;
    float occlusion;
};

vec3 sphereTraceBaseline(vec3 ro, vec3 rd, float tan_theta, vec3 rdx, vec3 rdy) {
    float t = TMIN;
    float hitId = -1.0;
    bool hit = false;
    int stepsTaken = 0;

    for (int i = min(u_zero, 0); i < u_max_steps && t < TMAX; i++) {
        stepsTaken++;
        vec3 p = ro + rd * t;
        vec2 h = sdf(p);

        float coneRad = t * tan_theta;
        float coneOcclusion = (1.0 - h.x / coneRad) * 0.5;

        if (OCCLUSION_HARD < coneOcclusion) {
            hitId = h.y;
            hit = true;
            break;
        }

        float stepSize = h.x * SPHERE_TRACE_STEPSIZE_MULT;
        #ifdef GRID_TRACE
        float d2cell = abs(sd2dBox(opRep(p, GRID).xz, 0.5 * GRID.xz));
        float baseStep = sign(stepSize) * min(max(d2cell, 0.01), abs(stepSize));
        #else
        float baseStep = max(stepSize, CONE_RAD_STEP_MULT * coneRad * 0.1);
        #endif
        if (u_hq_screenshot) {
            float hqCap = (abs(h.x) < 0.1) ? max(coneRad * 1.0, 0.005) : min(max(abs(h.x) * 0.5, 0.005), 0.25);
            t += min(baseStep, hqCap);
        } else {
            t += baseStep;
        }
    }

    if (!hit) {
        vec3 bgCol = clamp(FOG_COLOR - max(rd.y, 0.0) * 0.3, 0.0, 1.0);
#ifdef CTSS_ENABLE_INSPECT
        if (ivec2(gl_FragCoord.xy) == u_inspect_pixel) {
            insNumSamples = 0;
            insActiveK = 1;
            insNumSteps = stepsTaken;
            insHasFullHit = 0;
            insHasSecondaryEdge = 0;
            insUnionMask = 0u;
            insFinalT = t;
            insBgWeight = 1.0;
        }
#endif
        return bgCol;
    }

    vec3 pos = ro + rd * t;
    vec3 nor = calcNormal(pos);
    vec3 outCol = shadedColor(ro, rd, rdx, rdy, hitId, pos, nor);
#ifdef CTSS_ENABLE_INSPECT
    if (ivec2(gl_FragCoord.xy) == u_inspect_pixel) {
        insNumSamples = 1;
        insActiveK = 1;
        insNumSteps = stepsTaken;
        insHasFullHit = 1;
        insHasSecondaryEdge = 0;
        insUnionMask = 0xFFFFFFFFu;
        insFinalT = t;
        insBgWeight = 0.0;
        insSamples[0].geom    = vec4(hitId, t, t, t);
        insSamples[0].metrics = vec4(1.0, 1.0, 1.0, 0.0);
        insSamples[0].nor     = vec4(nor, 0.0);
        insSamples[0].nor2d   = vec4(0.0);
        insSamples[0].color   = vec4(outCol, 0.0);
        insSamples[0].masks   = uvec4(0xFFFFFFFFu, 0xFFFFFFFFu, 1u, 0u);
        insSamples[0].kMasks[0] = uvec4(0xFFFFFFFFu, 0u, 0u, 0u);
        for (int kz = 1; kz < 8; kz++) {
            insSamples[0].kMasks[kz] = uvec4(0u);
        }
    }
#endif
    return outCol;
}

// Float32 precision convergence margin scaled with ray depth t
float floatPrecMargin(float t) {
    return max(1e-5, t * 1e-5);
}

vec3 renderCTSS(vec3 ro, vec3 rd, float tan_theta, vec3 rdx, vec3 rdy) {
    SampleCTSS samples[CTSS_NUM_SAMPLES + 1];
    int numSamples = 0;
    bool hasHardHit = false;
    bool hasHitP = false;
    bool hardHitP = false;
    bool hasFullHit = false;
    vec2 hP = vec2(0.0);
    float tP = TMIN;
    float t = TMIN;
    uint hitTransMask = 0u;
    uint passTransMask = 0u;

    int travMode = ctssTraversalMode();
    int stepsTaken = 0;

    for (int numSteps = min(u_zero, 0); numSteps < u_max_steps && t < TMAX && numSamples < CTSS_NUM_SAMPLES; numSteps++) {
        stepsTaken++;
        vec3 p = ro + rd * t;
        uint queryMask = 0u;
        if (travMode == TRAVERSAL_LEGACY_SINGLE) {
            queryMask = (hitTransMask != 0u) ? 0xFFFFFFFFu : 0u;
        } else if (travMode == TRAVERSAL_INVERSE_SDF) {
            queryMask = hitTransMask | passTransMask;
        } else {
            queryMask = hitTransMask;
        }
        vec2 h = querySDFMask(p, queryMask);

        float coneRad = t * tan_theta;
        float coneOcclusion = (1.0 - h.x / coneRad) * 0.5;
        float eps = floatPrecMargin(t);

        bool hasHit = OCCLUSION_SOFT < coneOcclusion;
        bool hardHit = OCCLUSION_HARD < coneOcclusion;
        bool fullHit = OCCLUSION_STOP < coneOcclusion;
        // Detect border convergence by float32 precision margin when approaching a transparent surface
        if ((travMode == TRAVERSAL_INVERSE_SDF || travMode == TRAVERSAL_SKIP_BORDER) &&
            isTransparentSample(h.y) && h.x <= eps) {
            hasHit = true;
            hardHit = true;
            fullHit = true;
        }

        bool hitEntry = hasHit && !hasHitP;
        bool hitExit = !hasHit && hasHitP;
        bool hardHitEntry = hardHit && !hardHitP;

        // Close an open transparent hit group and start a new opaque sample if the ray transitions onto an opaque surface
        if (travMode >= TRAVERSAL_SKIP_MASK && hasHit && !hitEntry &&
            isTransparentSample(samples[numSamples].id) && !isTransparentSample(h.y)) {
            samples[numSamples].t_out = CONE_BACKTRACE_T(t, tan_theta);
            numSamples++;
            if (numSamples >= CTSS_NUM_SAMPLES) {
                hasHitP = hasHit;
                hardHitP = hardHit;
                break;
            }
            hitEntry = true;
            hardHitEntry = hardHit;
        }

        hasHitP = hasHit;
        hardHitP = hardHit;

        if (hasHit) {
            if (hitEntry) {
                hasHardHit = false;
                float t_entry = CONE_BACKTRACE_T(t, tan_theta);
                samples[numSamples].t_in = t_entry;
                samples[numSamples].t_out = t_entry;
                samples[numSamples].t_s = t_entry;
                samples[numSamples].position = ro + rd * t_entry;
                samples[numSamples].id = h.y;
                samples[numSamples].occlusion = coneOcclusion;
            }
            samples[numSamples].occlusion = max(samples[numSamples].occlusion, coneOcclusion);

            if (hardHitEntry && !hasHardHit) {
                hasHardHit = true;
                bool usePrevNormalPos = (travMode <= TRAVERSAL_LEGACY_JUMP) || (!hitEntry && abs(hP.y - h.y) < 0.1);
                if (usePrevNormalPos) {
                    float t_s = tP + hP.x;
                    samples[numSamples].t_s = t_s;
                    samples[numSamples].position = ro + rd * t_s;
                    samples[numSamples].id = hP.y;
                } else {
                    float t_s = (h.x < 0.0) ? max(TMIN, t + h.x) : CONE_BACKTRACE_T(t, tan_theta);
                    samples[numSamples].t_s = t_s;
                    samples[numSamples].position = ro + rd * t_s;
                    samples[numSamples].id = h.y;
                }
            }
        }

        if (hitExit || fullHit) {
            samples[numSamples].t_out = CONE_BACKTRACE_T(t, tan_theta);
            numSamples++;
        }

        if (fullHit) {
            if (isTransparentSample(h.y)) {
                uint layerBit = transLayerBit(h.y);
                if (travMode == TRAVERSAL_INVERSE_SDF) {
                    if ((hitTransMask & layerBit) == 0u && (passTransMask & layerBit) == 0u) {
                        if (queryPassingMask(p, layerBit).x < 1e9) {
                            passTransMask |= layerBit;
                            hasHitP = false;
                            hardHitP = false;
                            // If we converged right at or just outside the entry border, step across by precision margin into interior
                            if (h.x >= -eps) {
                                t += max(eps * 2.0, h.x + eps);
                            }
                            tP = t;
                            hP = vec2(1e10, -1.0);
                            continue;
                        } else {
                            hitTransMask = 0xFFFFFFFFu;
                            hasHitP = false;
                            hardHitP = false;
                            t += max(eps * 2.0, coneRad * 0.5);
                            tP = t;
                            hP = vec2(1e10, -1.0);
                            continue;
                        }
                    } else {
                        hasFullHit = true;
                        break;
                    }
                } else if (travMode == TRAVERSAL_SKIP_MASK || travMode == TRAVERSAL_SKIP_BORDER) {
                    float fallbackJump = u_hq_screenshot ? max(coneRad * 1.0, 0.002) : max(coneRad * 1.0, 0.02);
                    if ((hitTransMask & layerBit) == 0u) {
                        if (queryPassingMask(p, layerBit).x < 1e9) {
                            hitTransMask |= layerBit;
                        } else {
                            hitTransMask = 0xFFFFFFFFu;
                            t += fallbackJump;
                        }
                        hasHitP = false;
                        hardHitP = false;
                        tP = t;
                        hP = vec2(1e10, -1.0);
                        continue;
                    } else {
                        hasFullHit = true;
                        break;
                    }
                } else if (travMode == TRAVERSAL_LEGACY_JUMP) {
                    if ((hitTransMask & layerBit) == 0u) {
                        hitTransMask |= layerBit;
                        hasHitP = false;
                        hardHitP = false;
                        float legacyJump = u_hq_screenshot ? max(coneRad * 1.0, 0.002) : max(coneRad * 1.0, 0.18);
                        t += legacyJump;
                    } else {
                        hasFullHit = true;
                        break;
                    }
                } else {
                    // TRAVERSAL_LEGACY_SINGLE
                    if (hitTransMask == 0u) {
                        hitTransMask = 0xFFFFFFFFu;
                        hasHitP = false;
                        hardHitP = false;
                        float singleJump = u_hq_screenshot ? max(coneRad * 1.0, 0.002) : max(coneRad * 2.5, 0.08);
                        t += singleJump;
                    } else {
                        hasFullHit = true;
                        break;
                    }
                }
            } else {
                hasFullHit = true;
                break;
            }
        }

        hP = h;
        tP = t;
        float stepSize = h.x * SPHERE_TRACE_STEPSIZE_MULT;
        #ifdef GRID_TRACE
        float d2cell = abs(sd2dBox(opRep(p, GRID).xz, 0.5 * GRID.xz));
        float baseStep = max(min(max(d2cell, 0.01), abs(stepSize)), CONE_RAD_STEP_MULT * coneRad);
        #else
        float baseStep = max(stepSize, CONE_RAD_STEP_MULT * coneRad);
        #endif

        if (travMode == TRAVERSAL_INVERSE_SDF && passTransMask != 0u) {
            // Inverted SDF traversal inside active transparent layer(s): step by -dPass until exit border convergence
            vec2 hPass = queryPassingMask(p, passTransMask);
            if (hPass.x >= -eps) {
                // Converged at the exit border within float32 precision margin; mark exited layers done and move on
                uint tmp = passTransMask;
                while (tmp != 0u) {
                    int bitIdx = findLSB(tmp);
                    uint b = 1u << uint(bitIdx);
                    tmp &= ~b;
                    if (queryPassingMask(p, b).x >= -eps) {
                        passTransMask &= ~b;
                        hitTransMask |= b;
                    }
                }
                if (passTransMask == 0u) {
                    // Minimal precision-margin step across the exit border
                    t += min(baseStep, eps * 2.0);
                    continue;
                }
                hPass = queryPassingMask(p, passTransMask);
            }
            float invStep = max(-hPass.x, eps);
            float marchStep = min(baseStep, invStep);
            if (u_hq_screenshot) {
                float hqCap = (abs(h.x) < 0.1) ? max(coneRad * 1.0, 0.005) : min(max(abs(h.x) * 0.5, 0.005), 0.25);
                marchStep = min(marchStep, hqCap);
            }
            t += marchStep;
        } else {
            if (u_hq_screenshot) {
                float hqCap = (abs(h.x) < 0.1) ? max(coneRad * 1.0, 0.005) : min(max(abs(h.x) * 0.5, 0.005), 0.25);
                t += min(baseStep, hqCap);
            } else {
                t += baseStep;
            }
        }
    }

    vec3 right = normalize(cross(rd, vec3(0.0, 1.0, 0.0)));
    vec3 up = normalize(cross(right, rd));

    // Subpixel Edge Reconstruction (SER)
    bool hasSecondaryEdge = false;
    vec3 normalSecondaryEdge = vec3(0.0);
    vec2 normal2dResolvedEdge = vec2(0.0);

#if !CTSS_ISOLATED_VARIANT || (CTSS_CFG_USE_SER != 0)
    if (ctssSerIsEnabled() && numSamples > 0) {
        SampleCTSS lastSample = samples[numSamples - 1];
        if (OCCLUSION_STOP < lastSample.occlusion) {
            float coneRadius = lastSample.t_s * tan_theta;
            vec3 normalPrimaryEdge = calcNormal(lastSample.position);
            vec4 normalLarge = calcNormalH4(lastSample.position, SER_CONE_MULT_COS * coneRadius);

            float normalSimPrimary = dot(normalPrimaryEdge, normalLarge.xyz);
            float curvature = normalLarge.w;

            vec3 normalDiff = normalLarge.xyz - normalPrimaryEdge;
            hasSecondaryEdge = (normalSimPrimary < SER_COSSIM_THRESHOLD_MAX) &&
                               (SER_CURVATURE_THRESHOLD < abs(curvature)) &&
                               (dot(normalDiff, normalDiff) > 1e-10);

            if (hasSecondaryEdge) {
                vec3 searchDir = sign(curvature) * normalize(normalDiff);
                vec2 projDir = vec2(dot(right, searchDir), dot(up, searchDir));
                if (dot(projDir, projDir) > 1e-10) {
                    normal2dResolvedEdge = normalize(projDir);
                    searchDir = normalize(normal2dResolvedEdge.x * right + normal2dResolvedEdge.y * up);

                    vec3 resolvedPosition = lastSample.position + searchDir * SER_CONE_MULT * coneRadius;
                    normalSecondaryEdge = calcNormal(resolvedPosition);
                    vec2 h2 = sdf(resolvedPosition);
                    resolvedPosition = resolvedPosition - normalSecondaryEdge * h2.x * (1.0 - sign(h2.x) * OCCLUSION_EPS);

                    vec2 h1 = sdf(lastSample.position);
                    float occlusion = resolve_primary_edge_visibility(
                        normalPrimaryEdge, normalSecondaryEdge, h1.x, h2.x, rd, searchDir, SER_CONE_MULT * coneRadius
                    );

                    samples[numSamples - 1].occlusion = occlusion;

                    SampleCTSS resolvedSample;
                    resolvedSample.t_in = lastSample.t_in;
                    resolvedSample.t_out = lastSample.t_out;
                    resolvedSample.t_s = length(resolvedPosition - ro);
                    resolvedSample.position = resolvedPosition;
                    resolvedSample.id = h2.y;
                    resolvedSample.occlusion = 1.0;
                    samples[numSamples] = resolvedSample;
                    numSamples++;
                } else {
                    hasSecondaryEdge = false;
                }
            }
        }
    }
#endif

    // Visibility mask & color accumulation
    #define MAX_K_MASKS 32
    vec3 colorTotal = vec3(0.0);
    float weightTotal = 0.0;
    int visibilityMask = 0;
    int k_masks[MAX_K_MASKS];

    bool useTransp = ctssTranspIsEnabled();
    int bitmaskMode = ctssBitmaskMode();

    // Evaluate dynamic K = ceil(1.0 / leastOpacityPart) across pixel samples
    int dynamicK = clamp(u_transparency_k, 2, MAX_K_MASKS);
    if (useTransp && bitmaskMode == BITMASK_DYNAMIC_MULT && numSamples > 0) {
        float transmittance = 1.0;
        float leastOpacityPart = 1.0;
        for (int s = min(u_zero, 0); s < numSamples; s++) {
            float a = getSampleAlpha(samples[s].id);
            if (a < 0.99) {
                float part = a * transmittance;
                if (part > 0.001)
                    leastOpacityPart = min(leastOpacityPart, part);
                transmittance *= (1.0 - a);
            } else {
                if (transmittance > 0.001)
                    leastOpacityPart = min(leastOpacityPart, transmittance);
                transmittance = 0.0;
            }
        }
        if (transmittance > 0.001)
            leastOpacityPart = min(leastOpacityPart, transmittance);
        dynamicK = clamp(int(ceil(1.0 / max(leastOpacityPart, 1.0 / float(MAX_K_MASKS)) - 1e-5)), 2, MAX_K_MASKS);
    }
    for (int kz = min(u_zero, 0); kz < dynamicK; kz++) {
        k_masks[kz] = 0;
    }

    for (int i = min(u_zero, 0); i < numSamples; i++) {
        SampleCTSS smp = samples[i];
        vec3 nor = calcNormal(smp.position);
        if (hasSecondaryEdge && (i == numSamples - 1)) {
            nor = normalSecondaryEdge;
        }

        vec2 projN = vec2(dot(right, nor), dot(up, nor));
        vec2 nor2d = (dot(projN, projN) > 1e-10) ? normalize(projN) : vec2(0.0, 1.0);
        if (hasSecondaryEdge && (i == numSamples - 2)) {
            nor2d = normal2dResolvedEdge;
        }

        int visibilityMaskCrt = getVisibilityMask(smp.occlusion, nor2d);
        float weight = 0.0;
#ifdef CTSS_ENABLE_INSPECT
        int claimedBits = 0;
        int claimedSlots = 0;
        bool isInspectPixel = (ivec2(gl_FragCoord.xy) == u_inspect_pixel) && (i < 16);
        if (isInspectPixel) {
            for (int kz = 0; kz < 8; kz++) {
                insSamples[i].kMasks[kz] = uvec4(0u);
            }
        }
#endif

        if (useTransp) {
            float alpha = getSampleAlpha(smp.id);
            int totalAddedBits = 0;
            if (bitmaskMode == BITMASK_DYNAMIC_MULT) {
                // Multiplicative K-bitmasks accumulation: each layer claims alpha of the remaining free slots per bit
                int assigned = 0;
                for (int m = 0; m < dynamicK; m++) {
                    int bitsAtM = (visibilityMaskCrt & (~k_masks[m])) & (~assigned);
                    if (bitsAtM != 0) {
                        assigned |= bitsAtM;
                        int freeSlots = dynamicK - m;
                        int L_m = (alpha >= 0.99) ? freeSlots : max(1, int(round(alpha * float(freeSlots))));
                        L_m = min(L_m, freeSlots);
#ifdef CTSS_ENABLE_INSPECT
                        claimedBits |= bitsAtM;
                        claimedSlots = max(claimedSlots, L_m);
                        visibilityMask |= bitsAtM;
#endif
                        for (int j = 0; j < L_m; j++) {
                            int slot = m + j;
#ifdef CTSS_ENABLE_INSPECT
                            if (isInspectPixel && slot < 32) {
                                uint newlyAdded = uint(bitsAtM) & (~uint(k_masks[slot]));
                                insSamples[i].kMasks[slot >> 2][slot & 3] |= newlyAdded;
                            }
#endif
                            k_masks[slot] |= bitsAtM;
                        }
                        totalAddedBits += L_m * bitCount(uint(bitsAtM));
                    }
                }
            } else if (bitmaskMode == BITMASK_FIXED_SPILLOVER) {
                int L = (alpha >= 0.99) ? dynamicK : max(1, int(round(alpha * float(dynamicK))));
                for (int l = 0; l < L; l++) {
                    int remaining = visibilityMaskCrt;
                    for (int k = 0; k < dynamicK; k++) {
                        int available = remaining & (~k_masks[k]);
                        if (available != 0) {
#ifdef CTSS_ENABLE_INSPECT
                            if (isInspectPixel && k < 32) {
                                insSamples[i].kMasks[k >> 2][k & 3] |= uint(available);
                            }
                            claimedBits |= available;
                            claimedSlots++;
                            visibilityMask |= available;
#endif
                            k_masks[k] |= available;
                            totalAddedBits += bitCount(uint(available));
                            remaining &= ~available;
                            if (remaining == 0) break;
                        }
                    }
                }
            } else {
                // BITMASK_LEGACY_BREAK
                int L = (alpha >= 0.99) ? dynamicK : max(1, int(round(alpha * float(dynamicK))));
                for (int l = 0; l < L; l++) {
                    for (int k = 0; k < dynamicK; k++) {
                        int available = visibilityMaskCrt & (~k_masks[k]);
                        if (available != 0) {
#ifdef CTSS_ENABLE_INSPECT
                            if (isInspectPixel && k < 32) {
                                insSamples[i].kMasks[k >> 2][k & 3] |= uint(available);
                            }
                            claimedBits |= available;
                            claimedSlots++;
                            visibilityMask |= available;
#endif
                            k_masks[k] |= available;
                            totalAddedBits += bitCount(uint(available));
                            break;
                        }
                    }
                }
            }
            weight = max(MIN_SAMPLE_WEIGHT, float(totalAddedBits) / float(dynamicK * 32));
        } else {
            int added = visibilityMaskCrt & (~visibilityMask);
            visibilityMask |= added;
#ifdef CTSS_ENABLE_INSPECT
            claimedBits = added;
            claimedSlots = (added != 0) ? 1 : 0;
            if (isInspectPixel) {
                insSamples[i].kMasks[0][0] |= uint(added);
            }
#endif
            weight = max(MIN_SAMPLE_WEIGHT, float(bitCount(uint(added))) / 32.0);
        }

        vec3 col = shadedColor(ro, rd, rdx, rdy, smp.id, smp.position, nor);
        colorTotal += weight * col;
        weightTotal += weight;

#ifdef CTSS_ENABLE_INSPECT
        if (ivec2(gl_FragCoord.xy) == u_inspect_pixel && i < 16) {
            insSamples[i].geom    = vec4(smp.id, smp.t_in, smp.t_s, smp.t_out);
            insSamples[i].metrics = vec4(smp.occlusion, weight, useTransp ? getSampleAlpha(smp.id) : 1.0, 0.0);
            insSamples[i].nor     = vec4(nor, 0.0);
            insSamples[i].nor2d   = vec4(nor2d, 0.0, 0.0);
            insSamples[i].color   = vec4(col, 0.0);
            insSamples[i].masks   = uvec4(uint(visibilityMaskCrt), uint(claimedBits), uint(claimedSlots), 0u);
        }
#endif
    }

    float bgWeight = 0.0;
    if (!hasFullHit) {
        if (useTransp) {
            int totalOccupied = 0;
            for (int k = 0; k < dynamicK; k++) {
                totalOccupied += bitCount(uint(k_masks[k]));
            }
            bgWeight = max(0.0, 1.0 - float(totalOccupied) / float(dynamicK * 32));
        } else {
            bgWeight = 1.0 - float(bitCount(uint(visibilityMask))) / 32.0;
        }

        colorTotal += bgWeight * clamp(FOG_COLOR - max(rd.y, 0.0) * 0.3, 0.0, 1.0);
        weightTotal += bgWeight;
    }

    colorTotal /= max(MIN_SAMPLE_WEIGHT, weightTotal);
#ifdef CTSS_ENABLE_INSPECT
    if (ivec2(gl_FragCoord.xy) == u_inspect_pixel) {
        insNumSamples = min(numSamples, 16);
        insActiveK = useTransp ? dynamicK : 1;
        insNumSteps = stepsTaken;
        insHasFullHit = hasFullHit ? 1 : 0;
        insHasSecondaryEdge = hasSecondaryEdge ? 1 : 0;
        insUnionMask = uint(visibilityMask);
        insFinalT = t;
        insBgWeight = bgWeight;
    }
#endif
    return colorTotal;
}

vec3 render(vec3 ro, vec3 rd, float tan_theta, vec3 rdx, vec3 rdy) {
#if CTSS_ISOLATED_VARIANT && (CTSS_CFG_USE_CTSS == 0)
    return sphereTraceBaseline(ro, rd, tan_theta, rdx, rdy);
#elif CTSS_ISOLATED_VARIANT
    return renderCTSS(ro, rd, tan_theta, rdx, rdy);
#else
    if (!u_use_ctss) {
        return sphereTraceBaseline(ro, rd, tan_theta, rdx, rdy);
    }
    return renderCTSS(ro, rd, tan_theta, rdx, rdy);
#endif
}

mat3 setCamera(vec3 ro, vec3 ta, float cr) {
    vec3 cw = normalize(ta - ro);
    vec3 cp = vec3(sin(cr), cos(cr), 0.0);
    vec3 cu = normalize(cross(cw, cp));
    vec3 cv = cross(cu, cw);
    return mat3(cu, cv, cw);
}

void main() {
    vec2 pixel = gl_FragCoord.xy;

    float time = 32.0 + u_time * 0.25;
    float t_spin = (0.5 + 0.5 * sin(2.0 * 6.28 * 0.05 * time)) * 0.025;
    if (u_camera_static) {
        t_spin = 0.0;
    }

    vec2 mo;
    vec3 ta;
    vec3 ro;

#if SCENE == SCENE_PRIMITIVES
    mo = u_mouse.xy + vec2(0.4, 0.2);
    ta = vec3(0.5, 0.1, -0.8);
    ro = ta + 5.0 * vec3(sin(6.28 * (mo.x + t_spin)), 1.0 * mo.y, cos(6.28 * (mo.x + t_spin)));
#elif SCENE == SCENE_TRANSPARENCY
    mo = u_mouse.xy + vec2(0.4, 0.25);
    ta = vec3(0.0, 0.45, 0.40);
    ro = ta + 4.2 * vec3(sin(6.28 * (mo.x + t_spin)), 0.9 * mo.y + 0.2, cos(6.28 * (mo.x + t_spin)));
#elif SCENE == SCENE_SPONZA
    mo = u_mouse.xy + vec2(-0.05, 0.15);
    ta = vec3(-1.5, 0.5, 13.5);
    ro = ta + 0.1 * vec3(0.1 + sin(6.28 * (mo.x + t_spin)), -0.1 - 1.0 * mo.y, cos(6.28 * (mo.x + t_spin)));
#elif SCENE == SCENE_GRID_BOX
    mo = u_mouse.xy + vec2(0.4, 0.05);
    ta = vec3(2.0, 0.15, 1.6);
    ro = ta + 5.0 * vec3(1.0 - sin(6.28 * (mo.x + t_spin)), 0.1 + 2.0 * mo.y, cos(6.28 * (mo.x + t_spin)));
#elif SCENE == SCENE_TRANSPARENCY_LAYERS
    mo = u_mouse.xy + vec2(0.4, 0.25);
    ta = vec3(0.0, 0.42, 0.50);
    ro = ta + 4.2 * vec3(sin(6.28 * (mo.x + t_spin)), 0.9 * mo.y + 0.2, cos(6.28 * (mo.x + t_spin)));
#elif SCENE == SCENE_TRANSPARENCY_ROW
    mo = u_mouse.xy + vec2(0.38, 0.22);
    ta = vec3(0.0, 0.42, 0.60);
    ro = ta + 4.6 * vec3(sin(6.28 * (mo.x + t_spin)), 0.85 * mo.y + 0.15, cos(6.28 * (mo.x + t_spin)));
#elif SCENE == SCENE_TRANSPARENCY_9LAYERS
    mo = u_mouse.xy + vec2(0.34, 0.22);
    ta = vec3(0.0, 0.42, 0.40);
    ro = ta + 5.8 * vec3(sin(6.28 * (mo.x + t_spin)), 0.85 * mo.y + 0.15, cos(6.28 * (mo.x + t_spin)));
#endif

    mat3 ca = setCamera(ro, ta, 0.0);
    float tan_theta = 2.0 * PIXEL_SIZE_MULT / u_resolution.y / FOCAL_LENGTH;

    vec2 px = (2.0 * (pixel + vec2(1.0, 0.0)) - u_resolution) / u_resolution.y;
    vec2 py = (2.0 * (pixel + vec2(0.0, 1.0)) - u_resolution) / u_resolution.y;
    vec3 rdx = ca * normalize(vec3(px, FOCAL_LENGTH));
    vec3 rdy = ca * normalize(vec3(py, FOCAL_LENGTH));

    int aa = clamp(u_aa_factor, 1, 4);
    int aa_total = aa * aa;
    vec3 color = vec3(0.0);

    // Non-unrollable loop over SSAA grid using u_zero prevents compiler AST blowup
    for (int idx = min(u_zero, 0); idx < aa_total; idx++) {
        int m = idx / aa;
        int n = idx - m * aa;
        vec2 o = vec2(float(m), float(n)) / float(aa) - (0.5 - 1.0 / float(2 * aa));
        vec2 p = (2.0 * (pixel + o) - u_resolution) / u_resolution.y;
        vec3 fw = normalize(vec3(p, FOCAL_LENGTH));
        vec3 rd = ca * fw;
        color += render(ro, rd, tan_theta, rdx, rdy);
    }
    color /= float(aa_total);

    // Gain & gamma (matching pixelColor in render.cginc)
    color = color * 3.0 / (2.5 + color);
    color = pow(color, vec3(0.4545));

#ifdef CTSS_ENABLE_INSPECT
    if (ivec2(gl_FragCoord.xy) == u_inspect_pixel) {
        insFinalColor = vec4(color, 1.0);
    }
#endif

    FragColor = vec4(color, 1.0);
}
