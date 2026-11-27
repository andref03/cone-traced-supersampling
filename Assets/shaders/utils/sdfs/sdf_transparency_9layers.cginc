#ifndef SDF_TRANSPARENCY_9LAYERS_H
#define SDF_TRANSPARENCY_9LAYERS_H

#include "primitives.cginc"

#define ID_FLOOR 0.0
#define ID_OPAQUE_RED_SPHERE 15.0
#define ID_OPAQUE_GOLD_TORUS 25.0
#define ID_OPAQUE_BLUE_BOX 35.0

float2 sdf_opaque(in float3 p)
{
    float2 res = float2(1e10, 0.0);
    res = opU(res, float2(sdPlane(p, 0.0), ID_FLOOR));
    res = opU(res, float2(sdTorus((p - float3(0.0, 0.42, 2.35)).xzy, float2(0.28, 0.09)), ID_OPAQUE_GOLD_TORUS));
    res = opU(res, float2(sdSphere(p - float3(-0.70, 0.42, 2.35), 0.35), ID_OPAQUE_RED_SPHERE));
    res = opU(res, float2(sdBox(p - float3(0.70, 0.52, 2.35), float3(0.18, 0.52, 0.18)), ID_OPAQUE_BLUE_BOX));
    return res;
}

float2 evalTransLayer9(in float3 p, int idx)
{
    float z = -1.20 + 0.35 * float(idx - 1);
    float id = 100.0 + float(idx);
    if (idx == 1) return float2(sdRoundBox(p - float3(-0.08, 0.41, z), float3(0.40, 0.36, 0.04), 0.04), id);
    if (idx == 2) return float2(sdBox(p - float3(0.06, 0.40, z), float3(0.38, 0.38, 0.04)), id);
    if (idx == 3) return float2(sdSphere(p - float3(-0.04, 0.42, z), 0.36), id);
    if (idx == 4) return float2(sdRoundBox(p - float3(0.08, 0.41, z), float3(0.37, 0.35, 0.04), 0.04), id);
    if (idx == 5) return float2(sdBox(p - float3(-0.06, 0.40, z), float3(0.39, 0.37, 0.04)), id);
    if (idx == 6) return float2(sdSphere(p - float3(0.04, 0.42, z), 0.37), id);
    if (idx == 7) return float2(sdRoundBox(p - float3(-0.08, 0.41, z), float3(0.38, 0.36, 0.04), 0.04), id);
    if (idx == 8) return float2(sdBox(p - float3(0.06, 0.40, z), float3(0.37, 0.38, 0.04)), id);
    return float2(sdSphere(p - float3(0.00, 0.42, z), 0.38), id);
}

float2 sdf_query_mask_9(in float3 p, uint skipMask)
{
    float2 res = sdf_opaque(p);
    for (int idx = 1; idx <= 9; idx++)
    {
        if ((skipMask & (1u << (uint)idx)) == 0u)
        {
            res = opU(res, evalTransLayer9(p, idx));
        }
    }
    return res;
}

float2 sdf_passing_mask_9(in float3 p, uint passMask)
{
    float2 res = float2(1e10, -1.0);
    for (int idx = 1; idx <= 9; idx++)
    {
        if ((passMask & (1u << (uint)idx)) != 0u)
        {
            res = opU(res, evalTransLayer9(p, idx));
        }
    }
    return res;
}

float2 sdf(in float3 p)
{
    return sdf_query_mask_9(p, 0u);
}

#endif
