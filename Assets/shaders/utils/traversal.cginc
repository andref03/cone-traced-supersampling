#ifndef TRAVERSAL_H
#define TRAVERSAL_H

#include "sdf.cginc"
#include "render_defs.cginc"
#include "shading.cginc"

// returns float3(ray depth, object id, number of sphere tracing steps)
float3 sphereTrace(const float3 ro, const float3 rd, const float tan_theta, const int max_steps, const float tmin)
{
    float tmax = TMAX;
    float t = tmin;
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

float floatPrecMargin(float t)
{
    return max(1e-5, t * 1e-5);
}

#if !CTSS_ISOLATED_VARIANT || CTSS_CFG_USE_CTSS
void traceCTSSSamples(
    const float3 ro,
    const float3 rd,
    const float tan_theta,
    out sample_ctss samples[CTSS_NUM_SAMPLES + 1],
    out int numSamples,
    out bool hasFullHit,
    out int numSteps,
    out float finalT)
{
    // Initialize output array to satisfy HLSL compiler definite-assignment checks
    for (int initIdx = 0; initIdx <= CTSS_NUM_SAMPLES; initIdx++)
    {
        samples[initIdx].position = float3(0., 0., 0.);
        samples[initIdx].t_in = 0.;
        samples[initIdx].t_out = 0.;
        samples[initIdx].t_s = 0.;
        samples[initIdx].id = -1.;
        samples[initIdx].occlusion = 0.;
    }

    numSamples = 0;
    hasFullHit = false;
    numSteps = 0;

    bool hasHardHit = false;
    bool hasHitP = false;
    bool hardHitP = false;
    float2 hP = float2(0., 0.);

    float t = TMIN;
    float tP = t;
    float t_max = TMAX;

    uint hitTransMask = 0u;
    uint passTransMask = 0u;

    int travMode = ctssGetTraversalMode();
    bool transpOn = ctssTransparencyIsEnabled();

    for (; numSteps < _MAX_RAYMARCH_STEPS && t < t_max && numSamples < CTSS_NUM_SAMPLES; numSteps++)
    {
        float3 p = ro + rd * t;
        float2 h;
        if (!transpOn)
        {
            h = sdf(p);
        }
        else if (travMode == TRAVERSAL_LEGACY_SINGLE)
        {
            h = (hitTransMask != 0u) ? sdf_opaque(p) : sdf(p);
        }
        else if (travMode == TRAVERSAL_INVERSE_SDF)
        {
            h = querySDFMask(p, hitTransMask | passTransMask);
        }
        else
        {
            h = querySDFMask(p, hitTransMask);
        }

        float coneRad = t * tan_theta;
        float coneOcclusion = (1. - h.x / coneRad) / 2.;
        float eps = floatPrecMargin(t);

        bool hasHit = OCCLUSION_SOFT < coneOcclusion;
        bool hardHit = OCCLUSION_HARD < coneOcclusion;
        bool fullHit = OCCLUSION_STOP < coneOcclusion;

        if (transpOn && (travMode == TRAVERSAL_INVERSE_SDF || travMode == TRAVERSAL_SKIP_BORDER) &&
            isTransparentSample(h.y) && h.x <= eps)
        {
            hasHit = true;
            hardHit = true;
            fullHit = true;
        }

        bool hitEntry = hasHit && !hasHitP;
        bool hitExit = !hasHit && hasHitP;
        bool hardHitEntry = hardHit && !hardHitP;

        if ((travMode >= TRAVERSAL_SKIP_MASK) &&
            hasHit && !hitEntry && isTransparentSample(samples[numSamples].id) && !isTransparentSample(h.y))
        {
            samples[numSamples].t_out = CONE_BACKTRACE_T(t, tan_theta);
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

        hasHitP = hasHit;
        hardHitP = hardHit;

        if (hasHit)
        {
            if (hitEntry)
            {
                hasHardHit = false;
                float t_entry = CONE_BACKTRACE_T(t, tan_theta);
                samples[numSamples].t_in = t_entry;
                samples[numSamples].t_out = t_entry;
                samples[numSamples].t_s = t_entry;
                samples[numSamples].position = ro + rd * t_entry;
                samples[numSamples].id = h.y;
                samples[numSamples].occlusion = coneOcclusion;
            }

            samples[numSamples].occlusion = max(samples[numSamples].occlusion, coneOcclusion);

            if (hardHitEntry && !hasHardHit)
            {
                hasHardHit = true;
                bool useLegacyHardHit = (travMode == TRAVERSAL_LEGACY_SINGLE || travMode == TRAVERSAL_LEGACY_JUMP);
                if (useLegacyHardHit || (!hitEntry && abs(hP.y - h.y) < 0.1))
                {
                    float t_s = tP + hP.x;
                    samples[numSamples].t_s = t_s;
                    samples[numSamples].position = ro + rd * t_s;
                    samples[numSamples].id = hP.y;
                }
                else
                {
                    float t_s = (h.x < 0.0) ? max(TMIN, t + h.x) : CONE_BACKTRACE_T(t, tan_theta);
                    samples[numSamples].t_s = t_s;
                    samples[numSamples].position = ro + rd * t_s;
                    samples[numSamples].id = h.y;
                }
            }
        }

        if (hitExit || fullHit)
        {
            samples[numSamples].t_out = CONE_BACKTRACE_T(t, tan_theta);
            numSamples++;
        }

        bool didJump = false;
        if (fullHit)
        {
            bool handledTransparent = false;
            if (isTransparentSample(h.y))
            {
                uint layerBit = transLayerBit(h.y);
                if (travMode == TRAVERSAL_LEGACY_SINGLE)
                {
                    if (hitTransMask == 0u)
                    {
                        hitTransMask = 1u;
                        hasHitP = false;
                        hardHitP = false;
                        t += max(coneRad * 2.5, 0.08);
                        handledTransparent = true; // legacy falls through without didJump reset
                    }
                }
                else if (travMode == TRAVERSAL_LEGACY_JUMP)
                {
                    if ((hitTransMask & layerBit) == 0u)
                    {
                        hitTransMask |= layerBit;
                        hasHitP = false;
                        hardHitP = false;
                        t += (queryPassingMask(p, layerBit).x < 1e9) ? max(coneRad * 2.5, 0.18) : max(coneRad * 2.5, 0.10);
                        handledTransparent = true; // legacy falls through without didJump reset
                    }
                }
                else if (travMode == TRAVERSAL_SKIP_MASK || travMode == TRAVERSAL_SKIP_BORDER)
                {
                    if ((hitTransMask & layerBit) == 0u)
                    {
                        if (queryPassingMask(p, layerBit).x < 1e9)
                        {
                            hitTransMask |= layerBit;
                        }
                        else
                        {
                            hitTransMask = 0xFFFFFFFFu;
                            t += max(coneRad * 1.0, 0.02);
                        }
                        handledTransparent = true;
                        didJump = true;
                    }
                }
                else // TRAVERSAL_INVERSE_SDF
                {
                    if (((hitTransMask | passTransMask) & layerBit) == 0u)
                    {
                        if (queryPassingMask(p, layerBit).x < 1e9)
                        {
                            passTransMask |= layerBit;
                            if (h.x >= -eps)
                            {
                                t += max(eps * 2.0, h.x + eps);
                            }
                        }
                        else
                        {
                            hitTransMask = 0xFFFFFFFFu;
                            t += max(eps * 2.0, coneRad * 0.5);
                        }
                        handledTransparent = true;
                        didJump = true;
                    }
                }
            }

            if (!handledTransparent)
            {
                hasFullHit = true;
                break;
            }
        }

        if (didJump)
        {
            hasHitP = false;
            hardHitP = false;
            tP = t;
            hP = float2(1e10, -1.0);
        }
        else
        {
            hP = h;
            tP = t;

            float step = h.x * SPHERE_TRACE_STEPSIZE_MULT;
#ifdef GRID_TRACE
            float d2cell = abs(sd2dBox(opRep(p, GRID).xz, 0.5 * GRID.xz));
            float baseStep = max(min(max(d2cell, 0.01), abs(step)), CONE_RAD_STEP_MULT * coneRad);
#else
            float baseStep = max(step, CONE_RAD_STEP_MULT * coneRad);
#endif

            if (transpOn && (travMode == TRAVERSAL_INVERSE_SDF) && passTransMask != 0u)
            {
                float2 hPass = queryPassingMask(p, passTransMask);
                bool exitedAll = false;
                if (hPass.x >= -eps)
                {
                    for (int idx = 1; idx <= 11; idx++)
                    {
                        uint b = (1u << (uint)idx);
                        if ((passTransMask & b) != 0u && queryPassingMask(p, b).x >= -eps)
                        {
                            passTransMask &= ~b;
                            hitTransMask |= b;
                        }
                    }
                    if (passTransMask == 0u)
                    {
                        t += min(baseStep, eps * 2.0);
                        exitedAll = true;
                    }
                    else
                    {
                        hPass = queryPassingMask(p, passTransMask);
                    }
                }

                if (!exitedAll)
                {
                    float invStep = max(-hPass.x, eps);
                    t += min(baseStep, invStep);
                }
            }
            else
            {
                t += baseStep;
            }
        }
    }

    finalT = t;
}
#endif

#endif
