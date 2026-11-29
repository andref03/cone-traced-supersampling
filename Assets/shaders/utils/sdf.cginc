#ifndef SDF_H
#define SDF_H

/* SDF params and functions */

#include "scenes.cginc"
#include "math.cginc"

#if SCENE == SCENE_SHOWCASE
#include "sdfs/sdf_showcase.cginc"
#elif SCENE == SCENE_PRIMITIVES
#include "sdfs/sdf_primitives.cginc"
#elif SCENE == SCENE_GRID_RAND
#include "sdfs/sdf_grid_rand.cginc"
#elif SCENE == SCENE_GRID_BOX
#include "sdfs/sdf_grid_box.cginc"
#elif SCENE == SCENE_SINGLE
#include "sdfs/sdf_single.cginc"
#elif SCENE == SCENE_SPONZA
#include "sdfs/sdf_sponza.cginc"
#elif SCENE == SCENE_SPONZA_SHOWCASE
#include "sdfs/sdf_sponza_showcase.cginc"
#elif SCENE == SCENE_TRANSPARENCY
#include "sdfs/sdf_transparency.cginc"
#elif SCENE == SCENE_TRANSPARENCY_LAYERS
#include "sdfs/sdf_transparency_layers.cginc"
#elif SCENE == SCENE_TRANSPARENCY_ROW
#include "sdfs/sdf_transparency_row.cginc"
#elif SCENE == SCENE_TRANSPARENCY_9LAYERS
#include "sdfs/sdf_transparency_9layers.cginc"
#else
#include "sdfs/sdf_primitives.cginc"
#endif

// Minimal SkipMask abstraction: collapses directly to sdf(p) on all opaque scenes
#if SCENE == SCENE_TRANSPARENCY_9LAYERS
float2 sdfSkip(in float3 p, uint skipMask)
{
    return sdf_query_mask_9(p, skipMask);
}
#elif SCENE == SCENE_TRANSPARENCY_ROW
float2 sdfSkip(in float3 p, uint skipMask)
{
    return sdf_query(p, (skipMask & 4u) != 0u, (skipMask & 2u) != 0u, (skipMask & 8u) != 0u);
}
#elif SCENE == SCENE_TRANSPARENCY_LAYERS || SCENE == SCENE_TRANSPARENCY
float2 sdfSkip(in float3 p, uint skipMask)
{
    return sdf_query(p, (skipMask & 4u) != 0u, (skipMask & 2u) != 0u);
}
#else
#define sdfSkip(p, skipMask) sdf(p)
#endif

/* ---------------------------------------- */

#include "sdfs/normal_defs.cginc"

/* ---------------------------------------- */

float4 calcNormalH4(float3 pos, const float h) // gradient + 7-point Laplacian curvature
{
    static const float3 kAxialDirs[6] = {
        float3( 1.0,  0.0,  0.0), float3(-1.0,  0.0,  0.0),
        float3( 0.0,  1.0,  0.0), float3( 0.0, -1.0,  0.0),
        float3( 0.0,  0.0,  1.0), float3( 0.0,  0.0, -1.0)
    };
    float h0 = sdf(pos).x;
    float3 grad = float3(0.0, 0.0, 0.0);
    float laplacian = -6.0 * h0;
    UNITY_LOOP
    for (int i = 0; i < 6; i++)
    {
        float3 dir = kAxialDirs[i];
        float d = sdf(pos + dir * h).x;
        grad += dir * d;
        laplacian += d;
    }
    float3 n = (dot(grad, grad) > 1e-20) ? normalize(grad) : float3(0.0, 1.0, 0.0);
    return float4(n, laplacian);
}

// https://iquilezles.org/articles/normalsSDF/
#if NORMAL_IMPL==NORMAL_IMPL_UNITY
float3 calcNormalH(float3 pos, const float h)
{
    const float2 k = float2(h, 0);
    float3 grad = float3(sdf(pos + k.xyy).x - sdf(pos - k.xyy).x,
                         sdf(pos + k.yxy).x - sdf(pos - k.yxy).x,
                         sdf(pos + k.yyx).x - sdf(pos - k.yyx).x);
    return (dot(grad, grad) > 1e-20) ? normalize(grad) : float3(0.0, 1.0, 0.0);
}
#elif NORMAL_IMPL==NORMAL_IMPL_UNITY_TETRAHYDRON
float3 calcNormalH(float3 pos, const float h)
{
    const float2 k = float2(1., -1.);
    float3 grad = k.xyy * sdf(pos + k.xyy * h).x +
                  k.yyx * sdf(pos + k.yyx * h).x +
                  k.yxy * sdf(pos + k.yxy * h).x +
                  k.xxx * sdf(pos + k.xxx * h).x;
    return (dot(grad, grad) > 1e-20) ? normalize(grad) : float3(0.0, 1.0, 0.0);
}
#elif NORMAL_IMPL==NORMAL_IMPL_SHADERTOY
float3 calcNormalH(float3 pos, const float h)
{
    static const float3 kTetraDirs[4] = {
        float3( 0.5773, -0.5773, -0.5773),
        float3(-0.5773, -0.5773,  0.5773),
        float3(-0.5773,  0.5773, -0.5773),
        float3( 0.5773,  0.5773,  0.5773)
    };
    float3 n = float3(0.0, 0.0, 0.0);
    UNITY_LOOP
    for (int i = 0; i < 4; i++)
    {
        float3 e = kTetraDirs[i];
        n += e * sdf(pos + h * e).x;
    }
    return (dot(n, n) > 1e-20) ? normalize(n) : float3(0.0, 1.0, 0.0);
}
#endif

float3 calcNormal(float3 pos)
{
    return calcNormalH(pos, NORMAL_IMPL_EPS);
}

float3 calcNormal(float3 pos, const float h)
{
    return calcNormalH(pos, max(NORMAL_IMPL_EPS, h));
}

float3 normal2color(float2 normal)
{
    return float3((normal + 1.) / 2., 0);
}

float3 normal2color(float3 normal)
{
    return (normal + 1.) / 2.;
}

#endif
