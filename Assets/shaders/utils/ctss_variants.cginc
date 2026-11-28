#ifndef CTSS_VARIANTS_H
#define CTSS_VARIANTS_H

#include "ctss_types.cginc"

// Branch: feat/unity-invsdf-dynk
// Single fixed transparency configuration: InvSDF (with SkipMask) + DynK + ColoredShad.
// Eliminates multi-variant transparency #pragma multi_compile overhead in Unity.

#if defined(NO_CTSS) || defined(_CTSS_VAR_SPHERE_TRACE)
    #define CTSS_ISOLATED_VARIANT 1
    #define CTSS_CFG_USE_CTSS   0
    #define CTSS_CFG_USE_SER    0
    #define CTSS_CFG_USE_TRANSP 0
    #define CTSS_CFG_TRAVERSAL  TRAVERSAL_INVERSE_SDF
    #define CTSS_CFG_BITMASK    BITMASK_DYNAMIC_MULT
    #define CTSS_CFG_SHADOW     SHADOW_OPAQUE
#elif defined(_CTSS_VAR_CTSS_ONLY)
    #define CTSS_ISOLATED_VARIANT 1
    #define CTSS_CFG_USE_CTSS   1
    #define CTSS_CFG_USE_SER    0
    #define CTSS_CFG_USE_TRANSP 0
    #define CTSS_CFG_TRAVERSAL  TRAVERSAL_INVERSE_SDF
    #define CTSS_CFG_BITMASK    BITMASK_DYNAMIC_MULT
    #define CTSS_CFG_SHADOW     SHADOW_OPAQUE
#elif defined(_CTSS_VAR_CTSS_SER)
    #define CTSS_ISOLATED_VARIANT 1
    #define CTSS_CFG_USE_CTSS   1
    #define CTSS_CFG_USE_SER    1
    #define CTSS_CFG_USE_TRANSP 0
    #define CTSS_CFG_TRAVERSAL  TRAVERSAL_INVERSE_SDF
    #define CTSS_CFG_BITMASK    BITMASK_DYNAMIC_MULT
    #define CTSS_CFG_SHADOW     SHADOW_OPAQUE
#else
    // Default / _CTSS_VAR_INVSDF_DYNK: Fixed InvSDF + DynK + ColoredShad
    #define CTSS_ISOLATED_VARIANT 1
    #define CTSS_CFG_USE_CTSS   1
    #define CTSS_CFG_USE_SER    1
    #define CTSS_CFG_USE_TRANSP 1
    #define CTSS_CFG_TRAVERSAL  TRAVERSAL_INVERSE_SDF
    #define CTSS_CFG_BITMASK    BITMASK_DYNAMIC_MULT
    #define CTSS_CFG_SHADOW     SHADOW_TRANSLUCENT_COLOR
#endif

#endif
