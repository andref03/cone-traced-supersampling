#ifndef VISIBILITY_MASKS_H
#define VISIBILITY_MASKS_H

#include "render_defs.cginc"
#include "shading.cginc"

#define TWO_OVER_FIVE_MINUS_ONE (2. / 5. - 1.)
#define FOUR_OVER_FIVE_MINUS_ONE (4. / 5. - 1.)
#define SIX_OVER_FIVE_MINUS_ONE (6. / 5. - 1.)
#define EIGHT_OVER_FIVE_MINUS_ONE (8. / 5. - 1.)
#define TEN_OVER_FIVE_MINUS_ONE (10. / 5. - 1.)

#define VISMASK_MIN_NORMAL 0.001f
#define SHIFT(x, n) ((0 <= n) ? (x << n) : (x >> -n))

int getVisibilityMask(float coneOcclusion, float2 nor)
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

    return mask_int;
}

int bitCountOnes(int num)
{
    int count = 0;
    for (int i = 0; i < 32; i++)
    {
        count += num & 1;
        num = num >> 1;
    }
    return count;
}

#if !CTSS_ISOLATED_VARIANT || (CTSS_CFG_USE_TRANSP && (CTSS_CFG_BITMASK == BITMASK_DYNAMIC_MULT))
int computeDynamicK(sample_ctss samples[CTSS_NUM_SAMPLES + 1], int numSamples)
{
    float transmittance = 1.0;
    float leastOpacityPart = 1.0;
    for (int s = 0; s < numSamples; s++)
    {
        float a = getSampleAlpha(samples[s].id);
        if (a < 0.99)
        {
            float part = a * transmittance;
            if (part > 0.001)
                leastOpacityPart = min(leastOpacityPart, part);
            transmittance *= (1.0 - a);
        }
        else
        {
            if (transmittance > 0.001)
                leastOpacityPart = min(leastOpacityPart, transmittance);
            transmittance = 0.0;
        }
    }
    if (transmittance > 0.001)
        leastOpacityPart = min(leastOpacityPart, transmittance);

    return clamp((int)ceil(1.0 / max(leastOpacityPart, 1.0 / (float)MAX_K_MASKS) - 1e-5), 2, MAX_K_MASKS);
}
#endif

#if !CTSS_ISOLATED_VARIANT || (CTSS_CFG_USE_TRANSP && (CTSS_CFG_BITMASK == BITMASK_LEGACY_BREAK))
float accumBitmaskLegacyBreak(inout int k_masks[MAX_K_MASKS], int activeK, int visibilityMaskCrt, float alpha)
{
    int L = (alpha >= 0.99) ? activeK : max(1, (int)round(alpha * (float)activeK));
    int totalAddedBits = 0;
    for (int l = 0; l < L; l++)
    {
        for (int k = 0; k < activeK; k++)
        {
            int available = visibilityMaskCrt & (~k_masks[k]);
            if (available != 0)
            {
                k_masks[k] |= available;
                totalAddedBits += bitCountOnes(available);
                break;
            }
        }
    }
    return max(MIN_SAMPLE_WEIGHT, (float)totalAddedBits / (float)(activeK * 32));
}
#endif

#if !CTSS_ISOLATED_VARIANT || (CTSS_CFG_USE_TRANSP && (CTSS_CFG_BITMASK == BITMASK_FIXED_SPILLOVER))
float accumBitmaskFixedSpillover(inout int k_masks[MAX_K_MASKS], int activeK, int visibilityMaskCrt, float alpha)
{
    int L = (alpha >= 0.99) ? activeK : max(1, (int)round(alpha * (float)activeK));
    int totalAddedBits = 0;
    for (int l = 0; l < L; l++)
    {
        int remaining = visibilityMaskCrt;
        for (int k = 0; k < activeK && remaining != 0; k++)
        {
            int available = remaining & (~k_masks[k]);
            if (available != 0)
            {
                k_masks[k] |= available;
                totalAddedBits += bitCountOnes(available);
                remaining &= ~available;
            }
        }
    }
    return max(MIN_SAMPLE_WEIGHT, (float)totalAddedBits / (float)(activeK * 32));
}
#endif

#if !CTSS_ISOLATED_VARIANT || (CTSS_CFG_USE_TRANSP && (CTSS_CFG_BITMASK == BITMASK_DYNAMIC_MULT))
float accumBitmaskDynamicMult(inout int k_masks[MAX_K_MASKS], int activeK, int visibilityMaskCrt, float alpha)
{
    int assigned = 0;
    int totalAddedBits = 0;
    for (int m = 0; m < activeK; m++)
    {
        int bitsAtM = (visibilityMaskCrt & (~k_masks[m])) & (~assigned);
        if (bitsAtM != 0)
        {
            assigned |= bitsAtM;
            int freeSlots = activeK - m;
            int L_m = (alpha >= 0.99) ? freeSlots : max(1, (int)round(alpha * (float)freeSlots));
            L_m = min(L_m, freeSlots);
            for (int j = 0; j < L_m; j++)
            {
                k_masks[m + j] |= bitsAtM;
            }
            totalAddedBits += L_m * bitCountOnes(bitsAtM);
        }
    }
    return max(MIN_SAMPLE_WEIGHT, (float)totalAddedBits / (float)(activeK * 32));
}
#endif

float accumulateSampleVisibility(
    inout int visibilityMask,
    inout int k_masks[MAX_K_MASKS],
    int activeK,
    int visibilityMaskCrt,
    float sampleId)
{
#if CTSS_ISOLATED_VARIANT
    #if !CTSS_CFG_USE_TRANSP
        visibilityMaskCrt &= ~visibilityMask;
        visibilityMask |= visibilityMaskCrt;
        return max(MIN_SAMPLE_WEIGHT, bitCountOnes(visibilityMaskCrt) / 32.);
    #elif CTSS_CFG_BITMASK == BITMASK_LEGACY_BREAK
        return accumBitmaskLegacyBreak(k_masks, activeK, visibilityMaskCrt, getSampleAlpha(sampleId));
    #elif CTSS_CFG_BITMASK == BITMASK_FIXED_SPILLOVER
        return accumBitmaskFixedSpillover(k_masks, activeK, visibilityMaskCrt, getSampleAlpha(sampleId));
    #else
        return accumBitmaskDynamicMult(k_masks, activeK, visibilityMaskCrt, getSampleAlpha(sampleId));
    #endif
#else
    if (!ctssTransparencyIsEnabled())
    {
        visibilityMaskCrt &= ~visibilityMask;
        visibilityMask |= visibilityMaskCrt;
        return max(MIN_SAMPLE_WEIGHT, bitCountOnes(visibilityMaskCrt) / 32.);
    }
    float alpha = getSampleAlpha(sampleId);
    int mode = ctssGetBitmaskMode();
    if (mode == BITMASK_LEGACY_BREAK)
        return accumBitmaskLegacyBreak(k_masks, activeK, visibilityMaskCrt, alpha);
    if (mode == BITMASK_FIXED_SPILLOVER)
        return accumBitmaskFixedSpillover(k_masks, activeK, visibilityMaskCrt, alpha);
    return accumBitmaskDynamicMult(k_masks, activeK, visibilityMaskCrt, alpha);
#endif
}

float computeBackgroundWeight(int visibilityMask, int k_masks[MAX_K_MASKS], int activeK)
{
#if CTSS_ISOLATED_VARIANT
    #if !CTSS_CFG_USE_TRANSP
        return 1.0 - bitCountOnes(visibilityMask) / 32.0;
    #else
        int totalOccupied = 0;
        for (int k = 0; k < activeK; k++)
        {
            totalOccupied += bitCountOnes(k_masks[k]);
        }
        return max(0.0, 1.0 - (float)totalOccupied / (float)(activeK * 32));
    #endif
#else
    if (!ctssTransparencyIsEnabled())
        return 1.0 - bitCountOnes(visibilityMask) / 32.0;
    int totalOccupied = 0;
    for (int k = 0; k < activeK; k++)
    {
        totalOccupied += bitCountOnes(k_masks[k]);
    }
    return max(0.0, 1.0 - (float)totalOccupied / (float)(activeK * 32));
#endif
}

#endif
