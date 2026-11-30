#ifndef RENDER_DEFS_H
#define RENDER_DEFS_H

/* ---------------------------------------- */
// Compile-time mode isolation (maps lightweight shader keywords to original paper macros)

#if defined(_CTSS_MODE_ST)
    #define NO_CTSS
#elif defined(_CTSS_MODE_CTSS_SER)
    #define USE_SUBPIXEL_EDGE_RESOLVE
#elif defined(_CTSS_MODE_TRANSP)
    #define USE_SUBPIXEL_EDGE_RESOLVE
    #define USE_TRANSPARENCY
#endif

/* ---------------------------------------- */
// render parameters

#define MAX_AA_FACTOR 4
int _AA_FACTOR = 1;

/* ---------------------------------------- */
// CTSS parameters

#ifndef CTSS_NUM_SAMPLES
#define CTSS_NUM_SAMPLES 8 // maximum number of CTSS samples per pixel (original paper default)
#endif

#ifndef MAX_K_MASKS
#define MAX_K_MASKS 8 // max dynamic K bitmask depth (<= 31 supported by 5-bit-plane register counter)
#endif

#define USE_CTSS_WEIGHTED // toggle for using visibility-based weights; uncomment for uniform sample weights
// #define USE_CTSS_R // use CTSS Relaxed, faster approximation with sphere tracing termination at hard hit (not full hit)

// small value epsilon, precision for cone tracing intersections.
// Note: cone tracing eps=0.01 is similar to sphere tracing eps=0.0001
// min ~0.0005, else may have visual artifacts
#define OCCLUSION_EPS 0.01

#define OCCLUSION_SOFT (0. - OCCLUSION_EPS) // cone occlusion for soft hit detection
#define OCCLUSION_HARD (0.5 - OCCLUSION_EPS) // cone occlusion for hard hit detection

#ifdef USE_CTSS_R
#define OCCLUSION_STOP OCCLUSION_HARD // relaxed CTSS (faster, worse AA quality)
#else
#define OCCLUSION_STOP (1.0 - OCCLUSION_EPS) // full CTSS (slower, better AA quality)
#endif

#define MIN_SAMPLE_WEIGHT 0.01 // minimum allowed value for a soft hit group weight

#define SPHERE_TRACE_STEPSIZE_MULT 1.0 // controls step size as a multiple of SDF value, useful for non-ideal SDFs
#define CONE_RAD_STEP_MULT 0.5 // lower bound for the step size as a multiple of local cone radius

/* ---------------------------------------- */
// Subpixel Edge Reconstruction (SER) parameters

bool _USE_SUBPIXEL_EDGE_RESOLVE = true;
bool _SUBPIXEL_EDGE_RESOLVE_TWO_PLANE_INTERSECTION = true;
float _SUBPIXEL_EDGE_RESOLVE_CONE_MULT_COS = 2.0;
float _SUBPIXEL_EDGE_RESOLVE_CONE_MULT = 1.0;
float _SUBPIXEL_EDGE_RESOLVE_COSSIM_THRESHOLD_MAX = 0.999;
float _SUBPIXEL_EDGE_RESOLVE_COSSIM_THRESHOLD_MIN = 0.9;
float _SUBPIXEL_EDGE_RESOLVE_CURVATURE_THRESHOLD = 0.00001;

/* ---------------------------------------- */
// Transparency parameters (K-Bitmasks)

#ifdef USE_TRANSPARENCY
int _TRANSPARENCY_K = 4;
// Runtime ceiling for adaptive K. MAX_K_MASKS remains the shader's storage/loop limit.
int _TRANSPARENCY_K_MAX = MAX_K_MASKS;
float _TRANSPARENT_ALPHA_1 = 0.45;
float _TRANSPARENT_ALPHA_2 = 0.55;
float _TRANSPARENT_ALPHA_3 = 0.30;
#endif

/* ---------------------------------------- */
// Sphere tracing parameters

#define TMIN 0.01
#define TMAX 30.

#define MAX_RAYMARCH_STEPS 2048  // max SDF marching steps
float _MAX_RAYMARCH_STEPS = MAX_RAYMARCH_STEPS;

// cone radius expansion factor in units of pixel size
#define PIXEL_SIZE_MULT_INSCRIBED (1. / 2.)
#define PIXEL_SIZE_MULT_CIRCUMSCRIBED (1. / sqrt(2.))
#define PIXEL_SIZE_MULT_BALANCED (1. / ((2. + sqrt(2.)) / 2.))
#define PIXEL_SIZE_MULT PIXEL_SIZE_MULT_BALANCED

/* ---------------------------------------- */

#define CONE_BACKTRACE_T(t, tanT) (t * (1. - tanT / (1. + tanT)))
#define CONE_BACKTRACE_SPHERE_TRACE_MAX_STEPS 32

/* ---------------------------------------- */

#define BBOX_FLOOR_Y -0.25

/* ---------------------------------------- */

bool _CAMERA_STATIC = true;
float _CAMERA_SPIN = 0.025;
float _CAMERA_SPEED = 0.05;

/* ---------------------------------------- */

#define DEBUG_OPACITY 0.99

bool _DEBUG_SUBPIXEL_EDGE_RESOLVE_WEIGHT = false;
bool _DEBUG_SUBPIXEL_EDGE_RESOLVE_COSSIM = false;
bool _DEBUG_SUBPIXEL_EDGE_RESOLVE_DIRECTION = false;
bool _DEBUG_SUBPIXEL_EDGE_RESOLVE_CURVATURE = false;

#endif
