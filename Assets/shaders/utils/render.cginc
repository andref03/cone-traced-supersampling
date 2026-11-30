#ifndef RENDER_H
#define RENDER_H

#include "sdf.cginc"
#include "render_defs.cginc"
#include "shading.cginc"

float3x3 setCamera(float3 ro, float3 ta, float cr)
{
    float3 cw = normalize(ta - ro);
    float3 cp = float3(sin(cr), cos(cr), 0.);
    float3 cu = normalize(cross(cw, cp));
    float3 cv = (cross(cu, cw));
    return float3x3(cu, cv, cw);
}

// returns float3(ray depth, object id, number of sphere tracing steps)
float3 sphereTrace(const float3 ro, const float3 rd, const float tan_theta, const int max_steps, const float tmin)
{
    float tmax = TMAX;
    #ifdef BBOX_FLOOR
    float tp1 = (BBOX_FLOOR_Y - ro.y) / rd.y;
    if (tp1 > 0.)
    {
        tmax = min(tmax, tp1);
    }
    #endif

    float t = tmin;
    UNITY_LOOP
    for (int i = 0; i < max_steps && t < tmax; i++)
    {
        float3 p = ro + rd * t;
        float2 h = sdf(p);

        float coneRad = t * tan_theta;
        float coneOcclusion = (1. - h.x / coneRad) / 2.;

        if (OCCLUSION_HARD < coneOcclusion)
        {
            return float3(t, h.y, i);
        }

        float step = h.x * SPHERE_TRACE_STEPSIZE_MULT;
#ifdef GRID_TRACE
        float d2cell = abs(sd2dBox(opRep(p, GRID).xz, 0.5 * GRID.xz));
        t += sign(step) * min(max(d2cell, 0.01), abs(step));
#else
        t += step;
#endif
    }

    return float3(t, -1., -1);
}

#ifdef NO_CTSS
float3 render(const float3 ro, const float3 rd, const float tan_theta, const float3 rdx, const float3 rdy)
{
    float3 str = sphereTrace(ro, rd, tan_theta, (int)_MAX_RAYMARCH_STEPS, TMIN);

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
#else

#define TWO_OVER_FIVE_MINUS_ONE (2. / 5. - 1.)
#define FOUR_OVER_FIVE_MINUS_ONE (4. / 5. - 1.)
#define SIX_OVER_FIVE_MINUS_ONE (6. / 5. - 1.)
#define EIGHT_OVER_FIVE_MINUS_ONE (8. / 5. - 1.)
#define TEN_OVER_FIVE_MINUS_ONE (10. / 5. - 1.)

#define VISMASK_MIN_NORMAL 0.001f

#define SHIFT(x, n) ((0 <= n) ? (x << n): (x >> -n))

// Packed sample struct: 2 float4-aligned slots per sample (eliminates dead t_in/t_out and wasted .yzw lanes)
typedef struct
{
    float4 pos_id;  // xyz = sample position, w = material id
    float2 occ_ts;  // x = max cone occlusion, y = sample ray depth t_s (used by SER)
} sample_ctss;

uint getVisibilityMask(float coneOcclusion, float2 nor)
{
    float2 n = normalize(float2(
        clamp(abs(nor.x), VISMASK_MIN_NORMAL, 1.) * (nor.x < 0. ? -1. : 1.),
        clamp(abs(nor.y), VISMASK_MIN_NORMAL, 1.) * (nor.y < 0. ? -1. : 1.)
    ));

    float h = -(1. - 2. * coneOcclusion);
    float a = -n.x / n.y;
    float b = h * (n.y * n.y + n.x * n.x) / n.y;
    float t = 0.5f / a;

    float vis0 = saturate((-1.0 - b) * t + 0.5);
    float vis1 = saturate((TWO_OVER_FIVE_MINUS_ONE - b) * t + 0.5);
    float vis2 = saturate((FOUR_OVER_FIVE_MINUS_ONE - b) * t + 0.5);
    float vis3 = saturate((SIX_OVER_FIVE_MINUS_ONE - b) * t + 0.5);
    float vis4 = saturate((EIGHT_OVER_FIVE_MINUS_ONE - b) * t + 0.5);
    float vis5 = saturate((TEN_OVER_FIVE_MINUS_ONE - b) * t + 0.5);

    float vis_r = (0 < n.x) ? -1. : 0.;
    int shift0 = (int)(6. * (vis0 + vis_r));
    int shift1 = (int)(6. * (vis1 + vis_r));
    int shift2 = (int)(6. * (vis2 + vis_r));
    int shift3 = (int)(6. * (vis3 + vis_r));
    int shift4 = (int)(6. * (vis4 + vis_r));
    int shift5 = (int)(6. * (vis5 + vis_r));

    int mask_int = 0;
    int mask4 = 0x1E;
    int mask6 = 0x3F;
    mask_int |= (SHIFT(mask6, shift0) & mask4) << 27;
    mask_int |= (SHIFT(mask6, shift1) & mask6) << 22;
    mask_int |= (SHIFT(mask6, shift2) & mask6) << 16;
    mask_int |= (SHIFT(mask6, shift3) & mask6) << 10;
    mask_int |= (SHIFT(mask6, shift4) & mask6) << 4;
    mask_int |= (SHIFT(mask6, shift5) & mask4) >> 1;

    return (uint)mask_int;
}

uint bitCountOnesU(uint x)
{
#if SHADER_TARGET >= 50
    return countbits(x);
#else
    x = x - ((x >> 1u) & 0x55555555u);
    x = (x & 0x33333333u) + ((x >> 2u) & 0x33333333u);
    x = (x + (x >> 4u)) & 0x0F0F0F0Fu;
    return (x * 0x01010101u) >> 24u;
#endif
}

#ifdef USE_SUBPIXEL_EDGE_RESOLVE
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
#endif

float3 render(const float3 ro, const float3 rd, const float tan_theta, const float3 rdx, const float3 rdy)
{
    float3 colorTotal = float3(0., 0., 0.);
    float weightTotal = 0.;

    // Single local sample array (never passed to helper functions -> zero HLSLcc copy-in/out TempArrays)
#ifndef USE_SUBPIXEL_EDGE_RESOLVE
    sample_ctss samples[CTSS_NUM_SAMPLES];
#else
    sample_ctss samples[CTSS_NUM_SAMPLES + 1];
#endif

    int numSamples = 0;
    bool hasHardHit = false;
    bool hasHitP = false;
    bool hardHitP = false;
    float2 hP = float2(0., 0.);
    bool hasFullHit = false;

    float t = TMIN;
    float tP = t;
    float t_max = TMAX;
#ifdef BBOX_FLOOR
    float tp1 = (BBOX_FLOOR_Y - ro.y) / rd.y;
    if (tp1 > 0.)
    {
        t_max = min(t_max, tp1);
    }
#endif

#ifdef USE_TRANSPARENCY
    uint hitTransMask = 0u;
#endif

    int numSteps = 0;
    int maxSteps = (int)_MAX_RAYMARCH_STEPS;
    UNITY_LOOP
    for (; numSteps < maxSteps && t < t_max && numSamples < CTSS_NUM_SAMPLES; numSteps++)
    {
        float3 p = ro + rd * t;
#ifdef USE_TRANSPARENCY
        float2 h = sdfSkip(p, hitTransMask);
#else
        float2 h = sdf(p);
#endif

        float coneRad = t * tan_theta;
        float coneOcclusion = (1. - h.x / coneRad) / 2.;

        bool hasHit = OCCLUSION_SOFT < coneOcclusion;
        bool hardHit = OCCLUSION_HARD < coneOcclusion;
        bool fullHit = OCCLUSION_STOP < coneOcclusion;

        bool hitEntry = hasHit && !hasHitP;
        bool hitExit = !hasHit && hasHitP;
        bool hardHitEntry = hardHit && !hardHitP;

#ifdef USE_TRANSPARENCY
        // Close an open transparent hit group cleanly if cone transitions directly onto opaque geometry
        if (hasHit && !hitEntry && samples[numSamples].pos_id.w >= 100.0 && h.y < 100.0)
        {
            numSamples++;
            if (numSamples >= CTSS_NUM_SAMPLES)
            {
                hasHitP = hasHit;
                hardHitP = hardHit;
                break;
            }
            hitEntry = true;
            hardHitEntry = hardHit;
        }
#endif

        hasHitP = hasHit;
        hardHitP = hardHit;

        if (hasHit)
        {
            if (hitEntry)
            {
                hasHardHit = false;
                float t_entry = CONE_BACKTRACE_T(t, tan_theta);
                samples[numSamples].pos_id = float4(ro + rd * t_entry, h.y);
                samples[numSamples].occ_ts = float2(coneOcclusion, t_entry);
            }

            samples[numSamples].occ_ts.x = max(samples[numSamples].occ_ts.x, coneOcclusion);

            if (hardHitEntry && !hasHardHit)
            {
                hasHardHit = true;
#ifdef USE_TRANSPARENCY
                if (!hitEntry && abs(hP.y - h.y) < 0.1)
                {
                    float t_s = tP + hP.x;
                    samples[numSamples].pos_id = float4(ro + rd * t_s, hP.y);
                    samples[numSamples].occ_ts.y = t_s;
                }
                else
                {
                    float t_s = (h.x < 0.0) ? max(TMIN, t + h.x) : CONE_BACKTRACE_T(t, tan_theta);
                    samples[numSamples].pos_id = float4(ro + rd * t_s, h.y);
                    samples[numSamples].occ_ts.y = t_s;
                }
#else
                float t_s = tP + hP.x;
                samples[numSamples].pos_id = float4(ro + rd * t_s, hP.y);
                samples[numSamples].occ_ts.y = t_s;
#endif
            }
        }

        if (hitExit || fullHit)
        {
            numSamples++;
        }

        if (fullHit)
        {
#ifdef USE_TRANSPARENCY
            if (h.y >= 100.0)
            {
                uint layerBit = 1u << (uint)clamp((int)round(h.y - 100.0), 0, 31);
                if ((hitTransMask & layerBit) == 0u)
                {
                    hitTransMask |= layerBit;
                    hasHitP = false;
                    hardHitP = false;
                    tP = t;
                    hP = float2(1e10, -1.0);
                    continue;
                }
            }
#endif
            hasFullHit = true;
            break;
        }

        hP = h;
        tP = t;

        float step = h.x * SPHERE_TRACE_STEPSIZE_MULT;
#ifdef GRID_TRACE
        float d2cell = abs(sd2dBox(opRep(p, GRID).xz, 0.5 * GRID.xz));
        t += max(min(max(d2cell, 0.01), abs(step)), CONE_RAD_STEP_MULT * coneRad);
#else
        t += max(step, CONE_RAD_STEP_MULT * coneRad);
#endif
    }

#if defined(USE_CTSS_WEIGHTED) || defined(USE_SUBPIXEL_EDGE_RESOLVE)
    float3 right = normalize(cross(rd, float3(0., 1., 0.)));
    float3 up = normalize(cross(right, rd));
#endif

#ifdef USE_SUBPIXEL_EDGE_RESOLVE
    bool hasSecondaryEdge = false;
    float3 normalSecondaryEdge = float3(0., 0., 0.);
    float2 normal2dResolvedEdge = float2(0., 0.);

    // Run SER on final opaque full-occlusion sample (original paper invariant)
    if (hasFullHit && numSamples > 0)
    {
        sample_ctss lastSample = samples[numSamples - 1];
        if (OCCLUSION_STOP < lastSample.occ_ts.x)
        {
            float coneRadius = lastSample.occ_ts.y * tan_theta;
            float3 normalPrimaryEdge = calcNormal(lastSample.pos_id.xyz);
            float4 normalLarge = calcNormalH4(lastSample.pos_id.xyz, _SUBPIXEL_EDGE_RESOLVE_CONE_MULT_COS * coneRadius);

            float normalSimPrimary = dot(normalPrimaryEdge, normalLarge.xyz);
            float curvature = normalLarge.w;
            float3 normalDiff = normalLarge.xyz - normalPrimaryEdge;

            hasSecondaryEdge = (normalSimPrimary < _SUBPIXEL_EDGE_RESOLVE_COSSIM_THRESHOLD_MAX) &&
                               (_SUBPIXEL_EDGE_RESOLVE_CURVATURE_THRESHOLD < abs(curvature)) &&
                               (dot(normalDiff, normalDiff) > 1e-10);

            if (hasSecondaryEdge)
            {
                float3 searchDir = sign(curvature) * normalize(normalDiff);
                float2 projDir = float2(dot(right, searchDir), dot(up, searchDir));
                if (dot(projDir, projDir) > 1e-10)
                {
                    normal2dResolvedEdge = normalize(projDir);
                    searchDir = normalize(normal2dResolvedEdge.x * right + normal2dResolvedEdge.y * up);

                    float3 resolvedPosition = lastSample.pos_id.xyz + searchDir * _SUBPIXEL_EDGE_RESOLVE_CONE_MULT * coneRadius;
                    normalSecondaryEdge = calcNormal(resolvedPosition);
                    float2 h2 = sdf(resolvedPosition);
                    resolvedPosition = resolvedPosition - normalSecondaryEdge * h2.x * (1.0 - sign(h2.x) * OCCLUSION_EPS);

                    float2 h1 = sdf(lastSample.pos_id.xyz);
                    float occlusion = resolve_primary_edge_visibility(
                        normalPrimaryEdge, normalSecondaryEdge, h1.x, h2.x, rd,
                        searchDir, _SUBPIXEL_EDGE_RESOLVE_CONE_MULT * coneRadius);

                    samples[numSamples - 1].occ_ts.x = occlusion;

                    sample_ctss resolved_sample;
                    resolved_sample.pos_id = float4(resolvedPosition, h2.y);
                    resolved_sample.occ_ts = float2(1.0, length(resolvedPosition - ro));
                    samples[numSamples] = resolved_sample;
                    numSamples++;
                }
                else
                {
                    hasSecondaryEdge = false;
                }
            }
        }
    }
#endif

#ifdef USE_CTSS_WEIGHTED
    #ifdef USE_TRANSPARENCY
    // Compute Dynamic K inline (no array parameter copies)
    int maxK = clamp(_TRANSPARENCY_K_MAX, 2, MAX_K_MASKS);
    int activeK = clamp(_TRANSPARENCY_K, 2, maxK);
    if (numSamples > 0)
    {
        float transmittance = 1.0;
        float leastPart = 1.0;
        UNITY_LOOP
        for (int s = 0; s < numSamples; s++)
        {
            float a = getSampleAlpha(samples[s].pos_id.w);
            if (a < 0.99)
            {
                float part = a * transmittance;
                if (part > 0.001) leastPart = min(leastPart, part);
                transmittance *= (1.0 - a);
            }
            else
            {
                if (transmittance > 0.001) leastPart = min(leastPart, transmittance);
                transmittance = 0.0;
            }
        }
        if (transmittance > 0.001) leastPart = min(leastPart, transmittance);
        activeK = clamp((int)ceil(1.0 / max(leastPart, 1.0 / (float)maxK) - 1e-5), 2, maxK);
    }
    // Register-only bit-sliced K-bitmasks (5 bit-planes = exact 0..31 slot count per subpixel; ZERO TempArray)
    uint km_p0 = 0u, km_p1 = 0u, km_p2 = 0u, km_p3 = 0u, km_p4 = 0u, km_full = 0u;
    #else
    uint visibilityMask = 0u;
    #endif
#endif

    // Delayed shading & visibility aggregation
    UNITY_LOOP
    for (int i = 0; i < numSamples; i++)
    {
#ifdef USE_CTSS_WEIGHTED
    #ifdef USE_TRANSPARENCY
        if (km_full == 0xFFFFFFFFu) break;
    #else
        if (visibilityMask == 0xFFFFFFFFu) break;
    #endif
#endif

        sample_ctss sample = samples[i];
        float3 nor = calcNormal(sample.pos_id.xyz);
#ifdef USE_SUBPIXEL_EDGE_RESOLVE
        if (hasSecondaryEdge && (i == numSamples - 1))
            nor = normalSecondaryEdge;
#endif

#ifdef USE_CTSS_WEIGHTED
        float2 projN = float2(dot(right, nor), dot(up, nor));
        float2 nor2d = (dot(projN, projN) > 1e-10) ? normalize(projN) : float2(0.0, 1.0);
    #ifdef USE_SUBPIXEL_EDGE_RESOLVE
        if (hasSecondaryEdge && (i == numSamples - 2))
            nor2d = normal2dResolvedEdge;
    #endif

        uint visibilityMaskCrt = getVisibilityMask(sample.occ_ts.x, nor2d);

    #ifdef USE_TRANSPARENCY
        float alpha = getSampleAlpha(sample.pos_id.w);
        uint remaining = visibilityMaskCrt & (~km_full);
        if (remaining == 0u) continue;

        uint totalAddedBits = 0u;
        if (alpha >= 0.99)
        {
            // O(1) opaque fast path (zero loops)
            uint prev = bitCountOnesU(km_p0 & remaining)
                      + (bitCountOnesU(km_p1 & remaining) << 1u)
                      + (bitCountOnesU(km_p2 & remaining) << 2u)
                      + (bitCountOnesU(km_p3 & remaining) << 3u)
                      + (bitCountOnesU(km_p4 & remaining) << 4u);
            uint kU = (uint)activeK;
            km_p0 = (km_p0 & ~remaining) | (((kU & 1u)  != 0u) ? remaining : 0u);
            km_p1 = (km_p1 & ~remaining) | (((kU & 2u)  != 0u) ? remaining : 0u);
            km_p2 = (km_p2 & ~remaining) | (((kU & 4u)  != 0u) ? remaining : 0u);
            km_p3 = (km_p3 & ~remaining) | (((kU & 8u)  != 0u) ? remaining : 0u);
            km_p4 = (km_p4 & ~remaining) | (((kU & 16u) != 0u) ? remaining : 0u);
            km_full |= remaining;
            totalAddedBits = kU * bitCountOnesU(remaining) - prev;
        }
        else
        {
            // Exact multiplicative DynK over 5 bit-plane registers (zero inner loop, early exit)
            UNITY_LOOP
            for (int m = 0; m < activeK && remaining != 0u; m++)
            {
                uint mU = (uint)m;
                uint bitsAtM = remaining
                    & (((mU & 1u)  != 0u) ? km_p0 : ~km_p0)
                    & (((mU & 2u)  != 0u) ? km_p1 : ~km_p1)
                    & (((mU & 4u)  != 0u) ? km_p2 : ~km_p2)
                    & (((mU & 8u)  != 0u) ? km_p3 : ~km_p3)
                    & (((mU & 16u) != 0u) ? km_p4 : ~km_p4);
                if (bitsAtM != 0u)
                {
                    remaining &= ~bitsAtM;
                    int freeSlots = activeK - m;
                    int L_m = clamp((int)round(alpha * (float)freeSlots), 1, freeSlots);
                    uint newM = (uint)(m + L_m);
                    km_p0 = (km_p0 & ~bitsAtM) | (((newM & 1u)  != 0u) ? bitsAtM : 0u);
                    km_p1 = (km_p1 & ~bitsAtM) | (((newM & 2u)  != 0u) ? bitsAtM : 0u);
                    km_p2 = (km_p2 & ~bitsAtM) | (((newM & 4u)  != 0u) ? bitsAtM : 0u);
                    km_p3 = (km_p3 & ~bitsAtM) | (((newM & 8u)  != 0u) ? bitsAtM : 0u);
                    km_p4 = (km_p4 & ~bitsAtM) | (((newM & 16u) != 0u) ? bitsAtM : 0u);
                    if ((int)newM >= activeK) km_full |= bitsAtM;
                    totalAddedBits += (uint)L_m * bitCountOnesU(bitsAtM);
                }
            }
        }
        if (totalAddedBits == 0u) continue;
        float weight = (float)totalAddedBits / (float)(activeK * 32);
    #else
        visibilityMaskCrt &= ~visibilityMask;
        visibilityMask |= visibilityMaskCrt;
        float visibility = bitCountOnesU(visibilityMaskCrt) / 32.0;
        float weight = max(MIN_SAMPLE_WEIGHT, visibility);
    #endif
#else
        float weight = 1.0;
#endif

        float3 color = shadedColor(ro, rd, rdx, rdy, sample.pos_id.w, sample.pos_id.xyz, nor);
        colorTotal += weight * color;
        weightTotal += weight;
    }

    // background (sky)
    if (!hasFullHit)
    {
#ifdef USE_CTSS_WEIGHTED
    #ifdef USE_TRANSPARENCY
        uint totalOccupied = bitCountOnesU(km_p0)
                           + (bitCountOnesU(km_p1) << 1u)
                           + (bitCountOnesU(km_p2) << 2u)
                           + (bitCountOnesU(km_p3) << 3u)
                           + (bitCountOnesU(km_p4) << 4u);
        float bgWeight = max(0.0, 1.0 - (float)totalOccupied / (float)(activeK * 32));
    #else
        float bgWeight = 1.0 - bitCountOnesU(visibilityMask) / 32.0;
    #endif
#else
        float bgWeight = 1.0;
#endif

#ifdef WHITE_BG
        colorTotal += bgWeight * float3(1., 1., 1.);
#else
        colorTotal += bgWeight * float3(clamp(FOG_COLOR - max(rd.y, 0.) * 0.3, 0., 1.));
#endif
        weightTotal += bgWeight;
    }

    colorTotal /= max(MIN_SAMPLE_WEIGHT, weightTotal);
    return colorTotal;
}
#endif

float3 pixelColor(float2 pixel, float3 ro, float3 ta, float tan_theta, float focal_length)
{
    float3 color = float3(0., 0., 0.);
    float3x3 ca = setCamera(ro, ta, 0.);

    float2 px = (2. * (pixel + float2(1., 0.)) - _ScreenParams.xy) / _ScreenParams.y;
    float2 py = (2. * (pixel + float2(0., 1.)) - _ScreenParams.xy) / _ScreenParams.y;
    float3 rdx = mul(normalize(float3(px, focal_length)), ca);
    float3 rdy = mul(normalize(float3(py, focal_length)), ca);

    int aa_factor = (int)(clamp(_AA_FACTOR, 1.0, MAX_AA_FACTOR));

    UNITY_LOOP
    for (int m = 0; m < aa_factor; m++)
    UNITY_LOOP
    for (int n = 0; n < aa_factor; n++)
    {
        float2 o = float2(float(m), float(n)) / float(aa_factor) - (0.5 - 1. / float(2 * aa_factor));
        float2 p = (2. * (pixel + o) - _ScreenParams.xy) / _ScreenParams.y;
        float3 fw = normalize(float3(p, focal_length));
        float3 rd = mul(fw, ca);
        color += render(ro, rd, tan_theta, rdx, rdy);
    }
    color /= float(aa_factor * aa_factor);

    // gain
    color = color * 3. / (2.5 + color);

    // gamma
    color = pow(color, float3(0.4545, 0.4545, 0.4545));

    return color;
}

#endif
