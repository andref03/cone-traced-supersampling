#ifndef SER_H
#define SER_H

#include "sdf.cginc"
#include "render_defs.cginc"

float resolve_primary_edge_visibility(const float3 n1, const float3 n2, float h1, float h2,
    const float3 rd, const float3 searchDir, float coneRadius)
{
    float np1rd = dot(-rd, n1);
    float np2rd = dot(-rd, n2);
    float np1sd = dot(searchDir, n1);
    float np2sd = dot(searchDir, n2);

    float2 n1p = float2(np1sd, np1rd);
    float2 n2p = float2(np2sd, np2rd);

    float2 p1 = -h1 * n1p;
    float2 p2 = float2(coneRadius, 0.0) - h2 * n2p;

    n1p = (dot(n1p, n1p) > 1e-12) ? normalize(n1p) : float2(0.0, 1.0);
    n2p = (dot(n2p, n2p) > 1e-12) ? normalize(n2p) : float2(0.0, 1.0);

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

void applySubpixelEdgeResolve(
    const float3 ro,
    const float3 rd,
    float tan_theta,
    const float3 right,
    const float3 up,
    inout sample_ctss samples[CTSS_NUM_SAMPLES + 1],
    inout int numSamples,
    out bool hasSecondaryEdge,
    out float3 normalSecondaryEdge,
    out float2 normal2dResolvedEdge)
{
    hasSecondaryEdge = false;
    normalSecondaryEdge = float3(0., 0., 0.);
    normal2dResolvedEdge = float2(0., 0.);

#if CTSS_ISOLATED_VARIANT && !CTSS_CFG_USE_SER
    return;
#else
    if (!ctssSerIsEnabled() || numSamples <= 0)
        return;

    sample_ctss lastSample = samples[numSamples - 1];
    if (!(OCCLUSION_STOP < lastSample.occlusion))
        return;

    float coneRadius = lastSample.t_s * tan_theta;
    float3 normalPrimaryEdge = calcNormal(lastSample.position);
    float4 normalLarge = calcNormalH4(lastSample.position, _SUBPIXEL_EDGE_RESOLVE_CONE_MULT_COS * coneRadius);

    float normalSimPrimary = dot(normalPrimaryEdge, normalLarge.xyz);
    float curvature = normalLarge.w;
    float3 normalDiff = normalLarge.xyz - normalPrimaryEdge;

    hasSecondaryEdge = (normalSimPrimary < _SUBPIXEL_EDGE_RESOLVE_COSSIM_THRESHOLD_MAX) &&
                       (_SUBPIXEL_EDGE_RESOLVE_CURVATURE_THRESHOLD < abs(curvature)) &&
                       (dot(normalDiff, normalDiff) > 1e-10);

    if (!hasSecondaryEdge)
        return;

    float3 searchDir = sign(curvature) * normalize(normalDiff);
    float2 projDir = float2(dot(right, searchDir), dot(up, searchDir));
    if (dot(projDir, projDir) <= 1e-10)
    {
        hasSecondaryEdge = false;
        return;
    }

    normal2dResolvedEdge = normalize(projDir);
    searchDir = normalize(normal2dResolvedEdge.x * right + normal2dResolvedEdge.y * up);

    float3 resolvedPosition = lastSample.position + searchDir * _SUBPIXEL_EDGE_RESOLVE_CONE_MULT * coneRadius;
    normalSecondaryEdge = calcNormal(resolvedPosition);
    float2 h2 = sdf(resolvedPosition);
    resolvedPosition = resolvedPosition - normalSecondaryEdge * h2.x * (1.0 - sign(h2.x) * OCCLUSION_EPS);

    float2 h1 = sdf(lastSample.position);
    float occlusion = resolve_primary_edge_visibility(
        normalPrimaryEdge, normalSecondaryEdge, h1.x, h2.x, rd,
        searchDir, _SUBPIXEL_EDGE_RESOLVE_CONE_MULT * coneRadius);

    samples[numSamples - 1].occlusion = occlusion;

    sample_ctss resolved_sample;
    resolved_sample.t_in = lastSample.t_in;
    resolved_sample.t_out = lastSample.t_out;
    resolved_sample.t_s = length(resolvedPosition - ro);
    resolved_sample.position = resolvedPosition;
    resolved_sample.id = h2.y;
    resolved_sample.occlusion = 1.0;
    samples[numSamples] = resolved_sample;
    numSamples++;
#endif
}

#endif
