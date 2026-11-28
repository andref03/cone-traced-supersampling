#ifndef PIXEL_INSPECT_H
#define PIXEL_INSPECT_H

#ifdef CTSS_INSPECT_PASS

float lo16Bits(int m) { return (float)((uint)m & 0xFFFFu); }
float hi16Bits(int m) { return (float)(((uint)m >> 16) & 0xFFFFu); }

float4 inspectCTSSPixelSlot(
    const float2 slotUV,
    const float3 ro,
    const float3 rd,
    const float tan_theta,
    const float3 rdx,
    const float3 rdy)
{
    int sx = clamp((int)floor(slotUV.x * 32.0), 0, 31);
    int sy = clamp((int)floor(slotUV.y * 4.0), 0, 3);

    if (!ctssIsEnabled())
    {
        float3 str = sphereTrace(ro, rd, tan_theta, _MAX_RAYMARCH_STEPS, TMIN);
        float3 col = (str.z < 0)
            ? float3(clamp(FOG_COLOR - max(rd.y, 0.) * 0.3, 0., 1.))
            : shadedColor(ro, rd, rdx, rdy, str.y, ro + rd * str.x, calcNormal(ro + rd * str.x));
        float3 finalCol = pow(col * 3. / (2.5 + col), float3(0.4545, 0.4545, 0.4545));

        if (sx == 16 && sy == 2) return float4(str.z >= 0 ? 1.0 : 0.0, 1.0, str.z, str.x);
        if (sx == 16 && sy == 3) return float4(str.z < 0 ? 1.0 : 0.0, finalCol.r, finalCol.g, finalCol.b);
        if (sx == 18 && sy == 2) return float4(1234.0, str.z >= 0 ? 1.0 : 0.0, 0.0, 0.0);
        if (sx == 0 && str.z >= 0)
        {
            if (sy == 0) return float4(str.y, str.x, str.x, str.x);
            if (sy == 1) return float4(1.0, 1.0, 1.0, 0.0);
            if (sy == 2) return float4(0.0, 65535.0, 65535.0, 32.0);
            if (sy == 3) return float4(col.r, col.g, col.b, 32.0);
        }
        return float4(-1.0, 0.0, 0.0, 0.0);
    }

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
    for (int kz = 0; kz < activeK; kz++) k_masks[kz] = 0;
#endif

    float3 colorTotal = float3(0., 0., 0.);
    float weightTotal = 0.;
    int targetIdx = (sx < 16) ? sx : (sx - 16);
    bool isSampleQuery = (targetIdx < numSamples) && ((sx < 16) || (sy < 2));

    float4 captured0 = float4(-1.0, 0.0, 0.0, 0.0);
    float4 captured1 = float4(0.0, 0.0, 0.0, 0.0);
    float4 captured2 = float4(0.0, 0.0, 0.0, 0.0);
    float4 captured3 = float4(0.0, 0.0, 0.0, 0.0);
    float4 capturedEx0 = float4(0.0, 0.0, 0.0, 0.0);
    float4 capturedEx1 = float4(0.0, 0.0, 0.0, 0.0);

    UNITY_LOOP
    for (int i = 0; i < numSamples; i++)
    {
        sample_ctss smp = samples[i];
        float3 nor = calcNormal(smp.position);
        if (hasSecondaryEdge && (i == numSamples - 1)) nor = normalSecondaryEdge;

        float2 projN = float2(dot(right, nor), dot(up, nor));
        float2 nor2d = (dot(projN, projN) > 1e-10) ? normalize(projN) : float2(0.0, 1.0);
        if (hasSecondaryEdge && (i == numSamples - 2)) nor2d = normal2dResolvedEdge;

        int visibilityMaskCrt = getVisibilityMask(smp.occlusion, nor2d);
        int claimedBits = 0;
        int claimedSlots = 0;
        float weight = 0.0;

#if CTSS_SCENE_TRANSPARENT
        if (ctssTransparencyIsEnabled())
        {
            float alpha = getSampleAlpha(smp.id);
            int assigned = 0;
            int totalAddedBits = 0;
            UNITY_LOOP
            for (int m = 0; m < activeK; m++)
            {
                int bitsAtM = (visibilityMaskCrt & (~k_masks[m])) & (~assigned);
                if (bitsAtM != 0)
                {
                    assigned |= bitsAtM;
                    claimedBits |= bitsAtM;
                    visibilityMask |= bitsAtM;
                    int freeSlots = activeK - m;
                    int L_m = (alpha >= 0.99) ? freeSlots : max(1, (int)round(alpha * (float)freeSlots));
                    L_m = min(L_m, freeSlots);
                    claimedSlots = max(claimedSlots, L_m);
                    for (int j = 0; j < L_m; j++)
                    {
                        k_masks[m + j] |= bitsAtM;
                    }
                    totalAddedBits += L_m * bitCountOnes(bitsAtM);
                }
            }
            weight = max(MIN_SAMPLE_WEIGHT, (float)totalAddedBits / (float)(activeK * 32));
        }
        else
#endif
        {
            int added = visibilityMaskCrt & (~visibilityMask);
            visibilityMask |= added;
            claimedBits = added;
            claimedSlots = (added != 0) ? 1 : 0;
            weight = max(MIN_SAMPLE_WEIGHT, bitCountOnes(added) / 32.0);
        }

        float3 sCol = shadedColor(ro, rd, rdx, rdy, smp.id, smp.position, nor);
        colorTotal += weight * sCol;
        weightTotal += weight;

        if (isSampleQuery && i == targetIdx)
        {
            float alphaVal = getSampleAlpha(smp.id);
            captured0 = float4(smp.id, smp.t_in, smp.t_s, smp.t_out);
            captured1 = float4(smp.occlusion, weight, alphaVal, nor2d.x);
            captured2 = float4(nor2d.y, lo16Bits(visibilityMaskCrt), hi16Bits(visibilityMaskCrt), (float)bitCountOnes(visibilityMaskCrt));
            captured3 = float4(sCol.r, sCol.g, sCol.b, (float)bitCountOnes(claimedBits));
            capturedEx0 = float4(lo16Bits(claimedBits), hi16Bits(claimedBits), nor.x, nor.y);
            capturedEx1 = float4(nor.z, (float)claimedSlots, 0.0, 0.0);
        }
    }

    float bgWeight = 0.0;
    if (!hasFullHit)
    {
        bgWeight = computeBackgroundWeight(visibilityMask, k_masks, activeK);
#ifdef WHITE_BG
        colorTotal += bgWeight * float3(1., 1., 1.);
#else
        colorTotal += bgWeight * float3(clamp(FOG_COLOR - max(rd.y, 0.) * 0.3, 0., 1.));
#endif
        weightTotal += bgWeight;
    }

    colorTotal /= max(MIN_SAMPLE_WEIGHT, weightTotal);
    colorTotal = colorTotal * 3. / (2.5 + colorTotal);
    colorTotal = pow(colorTotal, float3(0.4545, 0.4545, 0.4545));

    if (sx < 16)
    {
        if (sy == 0) return captured0;
        if (sy == 1) return captured1;
        if (sy == 2) return captured2;
        return captured3;
    }
    if (sy == 0 && targetIdx < numSamples) return capturedEx0;
    if (sy == 1 && targetIdx < numSamples) return capturedEx1;
    if (sx == 16 && sy == 2) return float4((float)numSamples, (float)activeK, (float)numSteps, finalT);
    if (sx == 16 && sy == 3) return float4(bgWeight, colorTotal.r, colorTotal.g, colorTotal.b);
    if (sx == 17 && sy == 2) return float4(hasFullHit ? 1.0 : 0.0, hasSecondaryEdge ? 1.0 : 0.0, lo16Bits(visibilityMask), hi16Bits(visibilityMask));
    if (sx == 18 && sy == 2) return float4(1234.0, (float)numSamples, 0.0, 0.0);
    return float4(0.0, 0.0, 0.0, 0.0);
}

#endif
#endif
