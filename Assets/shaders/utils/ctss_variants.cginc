#ifndef CTSS_VARIANTS_H
#define CTSS_VARIANTS_H

#include "ctss_types.cginc"
#include "scenes.cginc"

// Branch: feat/unity-skipmask-dynk
// Single shader binary per scene (zero #pragma multi_compile variants).
// Strategies are fixed at compile time to SkipMask + DynK + ColoredShad,
// while CTSS / SER / Transparency toggles remain switchable cleanly via uniforms.

#define CTSS_ISOLATED_VARIANT 0

#define CTSS_FIXED_TRAVERSAL TRAVERSAL_SKIP_MASK
#define CTSS_FIXED_BITMASK   BITMASK_DYNAMIC_MULT
#define CTSS_FIXED_SHADOW    SHADOW_TRANSLUCENT_COLOR

#if defined(SCENE) && (SCENE == SCENE_TRANSPARENCY || SCENE == SCENE_TRANSPARENCY_LAYERS || SCENE == SCENE_TRANSPARENCY_ROW || SCENE == SCENE_TRANSPARENCY_9LAYERS)
    #define CTSS_SCENE_TRANSPARENT 1
#else
    #define CTSS_SCENE_TRANSPARENT 0
#endif

#endif
