#ifndef RENDER_H
#define RENDER_H

#include "ctss_types.cginc"
#include "ctss_variants.cginc"
#include "sdf.cginc"
#include "render_defs.cginc"
#include "shading.cginc"
#include "traversal.cginc"
#include "ser.cginc"
#include "visibility_masks.cginc"

#ifdef CTSS_INSPECT_PASS
#define CTSS_SCREEN_XY _INSPECT_SCREEN.xy
#define CTSS_SCREEN_Y  _INSPECT_SCREEN.y
#else
#define CTSS_SCREEN_XY _ScreenParams.xy
#define CTSS_SCREEN_Y  _ScreenParams.y
#endif

#include "pixel_inspect.cginc"

float3x3 setCamera(float3 ro, float3 ta, float cr)
{
    float3 cw = normalize(ta - ro);
    float3 cp = float3(sin(cr), cos(cr), 0.);
    float3 cu = normalize(cross(cw, cp));
    float3 cv = (cross(cu, cw));
    return float3x3(cu, cv, cw);
}

float3 renderSphereTraceBaseline(const float3 ro, const float3 rd, const float tan_theta, const float3 rdx, const float3 rdy)
{
    float3 str = sphereTrace(ro, rd, tan_theta, _MAX_RAYMARCH_STEPS, TMIN);

    if (str.z < 0)
    {
#ifdef WHITE_BG
        return float3(1., 1., 1.);
#else
        return float3(clamp(FOG_COLOR - max(rd.y, 0.) * 0.3, 0., 1.));
#endif
    }

    float3 pos = ro + rd * str.x;
    float3 nor = calcNormal(pos);
    return shadedColor(ro, rd, rdx, rdy, str.y, pos, nor);
}

#if !CTSS_ISOLATED_VARIANT || CTSS_CFG_USE_CTSS
float3 renderCTSSPipeline(const float3 ro, const float3 rd, const float tan_theta, const float3 rdx, const float3 rdy)
{
    sample_ctss samples[CTSS_NUM_SAMPLES + 1];
    int numSamples = 0;
    bool hasFullHit = false;
    int numSteps = 0;
    float finalT = TMIN;

    traceCTSSSamples(ro, rd, tan_theta, samples, numSamples, hasFullHit, numSteps, finalT);

    float3 right = normalize(cross(rd, float3(0., 1., 0.)));
    float3 up = normalize(cross(right, rd));

    bool hasSecondaryEdge = false;
    float3 normalSecondaryEdge = float3(0., 0., 0.);
    float2 normal2dResolvedEdge = float2(0., 0.);
    applySubpixelEdgeResolve(
        ro, rd, tan_theta, right, up,
        samples, numSamples, hasSecondaryEdge, normalSecondaryEdge, normal2dResolvedEdge);

    int visibilityMask = 0;
    int k_masks[MAX_K_MASKS];

    int activeK = clamp(_TRANSPARENCY_K, 2, MAX_K_MASKS);
#if CTSS_SCENE_TRANSPARENT
    #if CTSS_FIXED_BITMASK == BITMASK_DYNAMIC_MULT
    if (ctssTransparencyIsEnabled() && numSamples > 0)
    {
        activeK = computeDynamicK(samples, numSamples);
    }
    #endif
    UNITY_LOOP
    for (int kz = 0; kz < activeK; kz++)
    {
        k_masks[kz] = 0;
    }
#endif

    float3 colorTotal = float3(0., 0., 0.);
    float weightTotal = 0.;

    UNITY_LOOP
    for (int i = 0; i < numSamples; i++)
    {
        sample_ctss sample = samples[i];
        float3 nor = calcNormal(sample.position);
        if (hasSecondaryEdge && (i == numSamples - 1))
            nor = normalSecondaryEdge;

        float2 projN = float2(dot(right, nor), dot(up, nor));
        float2 nor2d = (dot(projN, projN) > 1e-10) ? normalize(projN) : float2(0.0, 1.0);
        if (hasSecondaryEdge && (i == numSamples - 2))
            nor2d = normal2dResolvedEdge;

        int visibilityMaskCrt = getVisibilityMask(sample.occlusion, nor2d);
        float weight = accumulateSampleVisibility(visibilityMask, k_masks, activeK, visibilityMaskCrt, sample.id);

        float3 color = shadedColor(ro, rd, rdx, rdy, sample.id, sample.position, nor);
        colorTotal += weight * color;
        weightTotal += weight;
    }

    if (!hasFullHit)
    {
        float bgWeight = computeBackgroundWeight(visibilityMask, k_masks, activeK);
#ifdef WHITE_BG
        colorTotal += bgWeight * float3(1., 1., 1.);
#else
        colorTotal += bgWeight * float3(clamp(FOG_COLOR - max(rd.y, 0.) * 0.3, 0., 1.));
#endif
        weightTotal += bgWeight;
    }

    return colorTotal / max(MIN_SAMPLE_WEIGHT, weightTotal);
}
#endif

float3 render(const float3 ro, const float3 rd, const float tan_theta, const float3 rdx, const float3 rdy)
{
#if CTSS_ISOLATED_VARIANT
    #if !CTSS_CFG_USE_CTSS
        return renderSphereTraceBaseline(ro, rd, tan_theta, rdx, rdy);
    #else
        return renderCTSSPipeline(ro, rd, tan_theta, rdx, rdy);
    #endif
#else
    if (!ctssIsEnabled())
        return renderSphereTraceBaseline(ro, rd, tan_theta, rdx, rdy);
    return renderCTSSPipeline(ro, rd, tan_theta, rdx, rdy);
#endif
}

float3 pixelColor(float2 pixel, float3 ro, float3 ta, float tan_theta, float focal_length)
{
    float3 color = float3(0., 0., 0.);
    float3x3 ca = setCamera(ro, ta, 0.);

    float2 px = (2. * (pixel + float2(1., 0.)) - CTSS_SCREEN_XY) / CTSS_SCREEN_Y;
    float2 py = (2. * (pixel + float2(0., 1.)) - CTSS_SCREEN_XY) / CTSS_SCREEN_Y;
    float3 rdx = mul(normalize(float3(px, focal_length)), ca);
    float3 rdy = mul(normalize(float3(py, focal_length)), ca);

    int aa_factor = (int)(clamp(_AA_FACTOR, 1.0, MAX_AA_FACTOR));

    UNITY_LOOP
    for (int m = 0; m < aa_factor; m++)
    UNITY_LOOP
    for (int n = 0; n < aa_factor; n++)
    {
        float2 o = float2(float(m), float(n)) / float(aa_factor) - (0.5 - 1. / float(2 * aa_factor));
        float2 p = (2. * (pixel + o) - CTSS_SCREEN_XY) / CTSS_SCREEN_Y;
        float3 fw = normalize(float3(p, focal_length));
        float3 rd = mul(fw, ca);
        color += render(ro, rd, tan_theta, rdx, rdy);
    }
    color /= float(aa_factor * aa_factor);

    // gain & gamma
    color = color * 3. / (2.5 + color);
    color = pow(color, float3(0.4545, 0.4545, 0.4545));

    return color;
}

#ifdef CTSS_INSPECT_PASS
float4 inspectPixelOutput(float2 slotUV, float2 pixel, float3 ro, float3 ta, float tan_theta, float focal_length)
{
    float3x3 ca = setCamera(ro, ta, 0.);
    float2 px = (2. * (pixel + float2(1., 0.)) - CTSS_SCREEN_XY) / CTSS_SCREEN_Y;
    float2 py = (2. * (pixel + float2(0., 1.)) - CTSS_SCREEN_XY) / CTSS_SCREEN_Y;
    float3 rdx = mul(normalize(float3(px, focal_length)), ca);
    float3 rdy = mul(normalize(float3(py, focal_length)), ca);

    float2 p = (2. * pixel - CTSS_SCREEN_XY) / CTSS_SCREEN_Y;
    float3 rd = mul(normalize(float3(p, focal_length)), ca);
    return inspectCTSSPixelSlot(slotUV, ro, rd, tan_theta, rdx, rdy);
}
#endif

#endif
