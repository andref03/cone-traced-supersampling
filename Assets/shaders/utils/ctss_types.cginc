#ifndef CTSS_TYPES_H
#define CTSS_TYPES_H

// Render pipeline modes
#define CTSS_PIPELINE_SPHERE_TRACE 0
#define CTSS_PIPELINE_CTSS_ONLY    1
#define CTSS_PIPELINE_CTSS_SER     2

// Transparent ray traversal strategies
#define TRAVERSAL_LEGACY_SINGLE 0
#define TRAVERSAL_LEGACY_JUMP   1
#define TRAVERSAL_SKIP_MASK     2
#define TRAVERSAL_INVERSE_SDF   3
#define TRAVERSAL_SKIP_BORDER   4

// K-bitmask visibility accumulation strategies
#define BITMASK_LEGACY_BREAK    0
#define BITMASK_FIXED_SPILLOVER 1
#define BITMASK_DYNAMIC_MULT    2

// Shadow & AO transparency strategies
#define SHADOW_OPAQUE             0
#define SHADOW_TRANSLUCENT_SCALAR 1
#define SHADOW_TRANSLUCENT_COLOR  2

typedef struct
{
    float3 position;
    float t_in;
    float t_out;
    float t_s;
    float id;
    float occlusion;
} sample_ctss;

int transLayerIdx(float id)
{
    return clamp((int)round(id - 100.0), 0, 31);
}

uint transLayerBit(float id)
{
    return (1u << (uint)transLayerIdx(id));
}

#endif
