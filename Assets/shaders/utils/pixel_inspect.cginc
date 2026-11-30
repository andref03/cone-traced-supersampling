#ifndef PIXEL_INSPECT_H
#define PIXEL_INSPECT_H

// Standalone right-click Pixel Inspector (used ONLY by Hidden/CTSSInspect/* shaders;
// zero overhead on the main rendering / benchmark shaders).

#include "UnityCG.cginc"
#include "render.cginc"

struct inspect_v_in
{
    float4 vertex : POSITION;
    float2 uv : TEXCOORD0;
};

struct inspect_v_out
{
    float2 uv : TEXCOORD0;
    float4 vertex : SV_POSITION;
};

uniform float4 _INSPECT_PIXEL;  // xy = clicked pixel (px + 0.5, py + 0.5)
uniform float4 _INSPECT_SCREEN; // xy = viewport width, height
uniform float4 _MousePos;

inspect_v_out inspectVert(inspect_v_in v)
{
    inspect_v_out o;
    o.vertex = UnityObjectToClipPos(v.vertex);
    o.uv = v.uv;
    return o;
}

float inspectLo16(uint m) { return (float)(m & 0xFFFFu); }
float inspectHi16(uint m) { return (float)((m >> 16u) & 0xFFFFu); }

float3 inspectToneMapGamma(float3 col)
{
    col = max(col, 0.0);
    col = col * 3.0 / (2.5 + col);
    return pow(col, float3(0.4545, 0.4545, 0.4545));
}

// Output layout in 32x20 ARGBFloat RenderTexture:
//   sy = 0..15, sx = 0..15 : (lo16(sliceMask[sx][sy]), hi16(sliceMask[sx][sy]), 0, 1)
//   sy = 16,    sx = 0..15 : (id, t_s, occlusion, weight)
//   sy = 17,    sx = 0..15 : (alpha, lo16(visMask), hi16(visMask), visPopcnt)
//   sy = 18,    sx = 0..15 : (toneMappedCol.r, g, b, claimedTotalSlotBits)
//   sy = 19,    sx = 0..15 : (nor.x, nor.y, nor.z, claimedUniqueBitsPopcnt)
//   sy = 16,    sx = 16    : (numSamples, activeK, numSteps, bgWeight)
//   sy = 17,    sx = 16    : (finalCol.r, finalCol.g, finalCol.b, hasFullHit ? 1 : 0)
//   sy = 18,    sx = 16    : (1234.0 sentinel, hasSecondaryEdge ? 1 : 0, totalOccupiedSlots, finalT)
float4 inspectCTSSPixel(float2 slotUV, float3 ro, float3 ta, float focal_length)
{
    int sx = clamp((int)floor(slotUV.x * 32.0), 0, 31);
    int sy = clamp((int)floor(slotUV.y * 20.0), 0, 19);

    float2 screenXY = max(_INSPECT_SCREEN.xy, float2(1.0, 1.0));
    float2 pixel = _INSPECT_PIXEL.xy;
    float tan_theta = 2.0 * PIXEL_SIZE_MULT / screenXY.y / focal_length;

    float3x3 ca = setCamera(ro, ta, 0.0);
    float2 px = (2.0 * (pixel + float2(1.0, 0.0)) - screenXY) / screenXY.y;
    float2 py = (2.0 * (pixel + float2(0.0, 1.0)) - screenXY) / screenXY.y;
    float3 rdx = mul(normalize(float3(px, focal_length)), ca);
    float3 rdy = mul(normalize(float3(py, focal_length)), ca);

    float2 pScr = (2.0 * pixel - screenXY) / screenXY.y;
    float3 rd = mul(normalize(float3(pScr, focal_length)), ca);

#ifdef NO_CTSS
    float3 str = sphereTrace(ro, rd, tan_theta, (int)_MAX_RAYMARCH_STEPS, TMIN);
    bool hit = (str.z >= 0.0);
    float3 rawCol;
    float3 nor = float3(0.0, 1.0, 0.0);
    if (!hit)
    {
#ifdef WHITE_BG
        rawCol = float3(1.0, 1.0, 1.0);
#else
        rawCol = clamp(FOG_COLOR - max(rd.y, 0.0) * 0.3, 0.0, 1.0);
#endif
    }
    else
    {
        float3 pos = ro + rd * str.x;
        nor = calcNormal(pos);
        rawCol = shadedColor(ro, rd, rdx, rdy, str.y, pos, nor);
    }
    float3 finalCol = inspectToneMapGamma(rawCol);

    if (sx == 16 && sy == 16) return float4(hit ? 1.0 : 0.0, 1.0, max(str.z, 0.0), hit ? 0.0 : 1.0);
    if (sx == 16 && sy == 17) return float4(finalCol.r, finalCol.g, finalCol.b, hit ? 1.0 : 0.0);
    if (sx == 16 && sy == 18) return float4(1234.0, 0.0, hit ? 32.0 : 0.0, str.x);
    if (hit && sx == 0)
    {
        if (sy == 0)  return float4(65535.0, 65535.0, 0.0, 1.0);
        if (sy == 16) return float4(str.y, str.x, 1.0, 1.0);
        if (sy == 17) return float4(1.0, 65535.0, 65535.0, 32.0);
        if (sy == 18) return float4(finalCol.r, finalCol.g, finalCol.b, 32.0);
        if (sy == 19) return float4(nor.x, nor.y, nor.z, 32.0);
    }
    return float4(0.0, 0.0, 0.0, 0.0);
#else
    float3 colorTotal = float3(0.0, 0.0, 0.0);
    float weightTotal = 0.0;

#ifndef USE_SUBPIXEL_EDGE_RESOLVE
    sample_ctss samples[CTSS_NUM_SAMPLES];
#else
    sample_ctss samples[CTSS_NUM_SAMPLES + 1];
#endif

    int numSamples = 0;
    bool hasHardHit = false;
    bool hasHitP = false;
    bool hardHitP = false;
    float2 hP = float2(0.0, 0.0);
    bool hasFullHit = false;

    float t = TMIN;
    float tP = t;
    float t_max = TMAX;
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
        float coneOcclusion = (1.0 - h.x / coneRad) / 2.0;

        bool hasHit = OCCLUSION_SOFT < coneOcclusion;
        bool hardHit = OCCLUSION_HARD < coneOcclusion;
        bool fullHit = OCCLUSION_STOP < coneOcclusion;

        bool hitEntry = hasHit && !hasHitP;
        bool hitExit = !hasHit && hasHitP;
        bool hardHitEntry = hardHit && !hardHitP;

#ifdef USE_TRANSPARENCY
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

    float3 right = normalize(cross(rd, float3(0.0, 1.0, 0.0)));
    float3 up = normalize(cross(right, rd));

    bool hasSecondaryEdge = false;
    float3 normalSecondaryEdge = float3(0.0, 0.0, 0.0);
    float2 normal2dResolvedEdge = float2(0.0, 0.0);

#ifdef USE_SUBPIXEL_EDGE_RESOLVE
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

#ifdef USE_TRANSPARENCY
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
    uint km_p0 = 0u, km_p1 = 0u, km_p2 = 0u, km_p3 = 0u, km_p4 = 0u, km_full = 0u;
#else
    int activeK = 1;
    uint visibilityMask = 0u;
#endif

    uint capturedSliceBits = 0u;
    float4 cap16 = float4(-1.0, 0.0, 0.0, 0.0);
    float4 cap17 = float4(0.0, 0.0, 0.0, 0.0);
    float4 cap18 = float4(0.0, 0.0, 0.0, 0.0);
    float4 cap19 = float4(0.0, 0.0, 0.0, 0.0);

    UNITY_LOOP
    for (int i = 0; i < numSamples; i++)
    {
        sample_ctss smp = samples[i];
        float3 nor = calcNormal(smp.pos_id.xyz);
#ifdef USE_SUBPIXEL_EDGE_RESOLVE
        if (hasSecondaryEdge && (i == numSamples - 1))
            nor = normalSecondaryEdge;
#endif

        float2 projN = float2(dot(right, nor), dot(up, nor));
        float2 nor2d = (dot(projN, projN) > 1e-10) ? normalize(projN) : float2(0.0, 1.0);
#ifdef USE_SUBPIXEL_EDGE_RESOLVE
        if (hasSecondaryEdge && (i == numSamples - 2))
            nor2d = normal2dResolvedEdge;
#endif

        uint visMask = getVisibilityMask(smp.occ_ts.x, nor2d);
        uint totalAddedBits = 0u;
        uint uniqueClaimed = 0u;
        float alpha = 1.0;
        float weight = 0.0;

#ifdef USE_TRANSPARENCY
        alpha = getSampleAlpha(smp.pos_id.w);
        uint remaining = visMask & (~km_full);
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
                uniqueClaimed |= bitsAtM;
                int freeSlots = activeK - m;
                int L_m = (alpha >= 0.99) ? freeSlots : clamp((int)round(alpha * (float)freeSlots), 1, freeSlots);
                uint newM = (uint)(m + L_m);

                // Exact slice occupancy attribution for the K x 32 matrix
                if (i == sx && sy >= m && sy < (m + L_m))
                    capturedSliceBits |= bitsAtM;

                km_p0 = (km_p0 & ~bitsAtM) | (((newM & 1u)  != 0u) ? bitsAtM : 0u);
                km_p1 = (km_p1 & ~bitsAtM) | (((newM & 2u)  != 0u) ? bitsAtM : 0u);
                km_p2 = (km_p2 & ~bitsAtM) | (((newM & 4u)  != 0u) ? bitsAtM : 0u);
                km_p3 = (km_p3 & ~bitsAtM) | (((newM & 8u)  != 0u) ? bitsAtM : 0u);
                km_p4 = (km_p4 & ~bitsAtM) | (((newM & 16u) != 0u) ? bitsAtM : 0u);
                if ((int)newM >= activeK) km_full |= bitsAtM;
                totalAddedBits += (uint)L_m * bitCountOnesU(bitsAtM);
            }
        }
        weight = (totalAddedBits > 0u) ? ((float)totalAddedBits / (float)(activeK * 32)) : 0.0;
#else
        uint added = visMask & (~visibilityMask);
        visibilityMask |= added;
        uniqueClaimed = added;
        totalAddedBits = bitCountOnesU(added);
        if (i == sx && sy == 0)
            capturedSliceBits = added;
        weight = max(MIN_SAMPLE_WEIGHT, (float)totalAddedBits / 32.0);
#endif

        float3 sCol = shadedColor(ro, rd, rdx, rdy, smp.pos_id.w, smp.pos_id.xyz, nor);
        if (weight > 0.0)
        {
            colorTotal += weight * sCol;
            weightTotal += weight;
        }

        if (i == sx)
        {
            float3 dispCol = inspectToneMapGamma(sCol);
            cap16 = float4(smp.pos_id.w, smp.occ_ts.y, smp.occ_ts.x, weight);
            cap17 = float4(alpha, inspectLo16(visMask), inspectHi16(visMask), (float)bitCountOnesU(visMask));
            cap18 = float4(dispCol.r, dispCol.g, dispCol.b, (float)totalAddedBits);
            cap19 = float4(nor.x, nor.y, nor.z, (float)bitCountOnesU(uniqueClaimed));
        }
    }

    uint totalOccupied = 0u;
    float bgWeight = 0.0;
#ifdef USE_TRANSPARENCY
    totalOccupied = bitCountOnesU(km_p0)
                  + (bitCountOnesU(km_p1) << 1u)
                  + (bitCountOnesU(km_p2) << 2u)
                  + (bitCountOnesU(km_p3) << 3u)
                  + (bitCountOnesU(km_p4) << 4u);
#else
    totalOccupied = bitCountOnesU(visibilityMask);
#endif

    if (!hasFullHit)
    {
        bgWeight = max(0.0, 1.0 - (float)totalOccupied / (float)(activeK * 32));
#ifdef WHITE_BG
        colorTotal += bgWeight * float3(1.0, 1.0, 1.0);
#else
        colorTotal += bgWeight * clamp(FOG_COLOR - max(rd.y, 0.0) * 0.3, 0.0, 1.0);
#endif
        weightTotal += bgWeight;
    }

    colorTotal /= max(MIN_SAMPLE_WEIGHT, weightTotal);
    float3 finalCol = inspectToneMapGamma(colorTotal);

    if (sx < 16 && sy < 16)
        return float4(inspectLo16(capturedSliceBits), inspectHi16(capturedSliceBits), 0.0, 1.0);
    if (sx < 16 && sy == 16) return cap16;
    if (sx < 16 && sy == 17) return cap17;
    if (sx < 16 && sy == 18) return cap18;
    if (sx < 16 && sy == 19) return cap19;

    if (sx == 16 && sy == 16) return float4((float)numSamples, (float)activeK, (float)numSteps, bgWeight);
    if (sx == 16 && sy == 17) return float4(finalCol.r, finalCol.g, finalCol.b, hasFullHit ? 1.0 : 0.0);
    if (sx == 16 && sy == 18) return float4(1234.0, hasSecondaryEdge ? 1.0 : 0.0, (float)totalOccupied, t);

    return float4(0.0, 0.0, 0.0, 0.0);
#endif
}

#endif
