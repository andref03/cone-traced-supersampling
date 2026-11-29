#ifndef SHADING_H
#define SHADING_H

#include "sdf.cginc"
#include "render_defs.cginc"
#include "shading_defs.cginc"

#if (SCENE == SCENE_TRANSPARENCY || SCENE == SCENE_TRANSPARENCY_LAYERS || SCENE == SCENE_TRANSPARENCY_ROW || SCENE == SCENE_TRANSPARENCY_9LAYERS)
#define CTSS_HAS_GLASS_PALETTE 1
#else
#define CTSS_HAS_GLASS_PALETTE 0
#endif

float3 code2color(const in float m)
{
#if CTSS_HAS_GLASS_PALETTE
    if (abs(m - 15.0) < 0.1) return float3(0.95, 0.15, 0.15);  // Opaque Red Sphere
    if (abs(m - 25.0) < 0.1) return float3(0.95, 0.75, 0.12);  // Opaque Gold Torus
    if (abs(m - 35.0) < 0.1) return float3(0.15, 0.40, 0.95);  // Opaque Blue Box
    if (abs(m - 101.0) < 0.1) return float3(0.18, 0.82, 0.95); // Cyan Glass
    if (abs(m - 102.0) < 0.1) return float3(0.95, 0.55, 0.18); // Amber Glass
    if (abs(m - 103.0) < 0.1) return float3(0.95, 0.20, 0.75); // Magenta Glass
    if (abs(m - 104.0) < 0.1) return float3(0.20, 0.90, 0.45); // Emerald Glass
    if (abs(m - 105.0) < 0.1) return float3(0.60, 0.30, 0.95); // Violet Glass
    if (abs(m - 106.0) < 0.1) return float3(0.98, 0.40, 0.35); // Coral Glass
    if (abs(m - 107.0) < 0.1) return float3(0.25, 0.60, 0.98); // Azure Glass
    if (abs(m - 108.0) < 0.1) return float3(0.65, 0.95, 0.25); // Lime Glass
    if (abs(m - 109.0) < 0.1) return float3(0.98, 0.80, 0.25); // Gold Glass
#endif
    return 0.2 + 0.2 * sin(m * 2. + float3(0., 1., 2.));
}

#ifdef USE_TRANSPARENCY
float getSampleAlpha(float id)
{
#if SCENE == SCENE_TRANSPARENCY_9LAYERS
    if (id >= 100.5 && id <= 109.5)
        return 0.15;
#else
    if (abs(id - 101.0) < 0.1)
        return clamp(_TRANSPARENT_ALPHA_1, 0.05, 0.95);
    if (abs(id - 102.0) < 0.1)
        return clamp(_TRANSPARENT_ALPHA_2, 0.05, 0.95);
    if (abs(id - 103.0) < 0.1)
        return clamp(_TRANSPARENT_ALPHA_3, 0.05, 0.95);
#endif
    return 1.0;
}

float3 transparentShadowFilter(float id, float penumbra)
{
    float alpha = getSampleAlpha(id);
    float3 atten = lerp(float3(1.0, 1.0, 1.0), code2color(id), sqrt(alpha)) * (1.0 - alpha);
    return lerp(atten, float3(1.0, 1.0, 1.0), penumbra);
}

// Zero-array approximate colored soft shadow (pure scalar registers; no transPen[] TempArray)
float3 calcSoftshadow(in float3 ro, in float3 rd, in float mint, in float tmax, in float selfId)
{
    float opaqueRes = 1.0;
    float3 trans = float3(1.0, 1.0, 1.0);
    uint skipMask = (selfId >= 100.0) ? (1u << (uint)clamp((int)round(selfId - 100.0), 0, 31)) : 0u;
    float curGlassId = -1.0;
    float curGlassPen = 1.0;

    float t = mint;
    UNITY_LOOP
    for (int i = 0; i < MAX_SHADOW_STEPS; i++)
    {
        float3 p = ro + rd * t;
        float2 h = sdfSkip(p, skipMask);
        float s = clamp(8.0 * h.x / t, 0.0, 1.0);
        float pen = s * s * (3.0 - 2.0 * s);

        if (h.y >= 100.0)
        {
            if (curGlassId >= 100.0 && abs(h.y - curGlassId) > 0.1)
            {
                trans *= transparentShadowFilter(curGlassId, curGlassPen);
                curGlassPen = 1.0;
            }
            curGlassId = h.y;
            curGlassPen = min(curGlassPen, pen);
            if (h.x <= 0.0)
            {
                uint layerBit = 1u << (uint)clamp((int)round(h.y - 100.0), 0, 31);
                trans *= transparentShadowFilter(curGlassId, curGlassPen);
                curGlassId = -1.0;
                curGlassPen = 1.0;
                if ((skipMask & layerBit) == 0u)
                {
                    skipMask |= layerBit;
                    continue;
                }
                t += MIN_SHADOW_STEP_SIZE;
                continue;
            }
        }
        else
        {
            opaqueRes = min(opaqueRes, pen);
            if (opaqueRes < 0.004) break;
        }

        t += clamp(h.x, MIN_SHADOW_STEP_SIZE, MAX_SHADOW_STEP_SIZE);
        if (t > tmax) break;
    }

    if (curGlassId >= 100.0)
        trans *= transparentShadowFilter(curGlassId, curGlassPen);

    return clamp(opaqueRes * trans, 0.0, 1.0);
}
#else
// http://iquilezles.org/www/articles/rmshadows/rmshadows.htm
float calcSoftshadow(in float3 ro, in float3 rd, in float mint, in float tmax)
{
    float res = 1.;
    float t = mint;
    UNITY_LOOP
    for (int i = 0; i < MAX_SHADOW_STEPS; i++)
    {
        float3 p = ro + rd * t;
        float h = sdf(p).x;
        float s = clamp(8. * h / t, 0., 1.);
        res = min(res, s * s * (3. - 2. * s));

        #ifdef GRID
        float d2cell = abs(sd2dBox(opRep(p, GRID).xz, 0.5 * GRID.xz));
        t += clamp(sign(h) * min(max(d2cell, 0.01), abs(h)), MIN_SHADOW_STEP_SIZE, MAX_SHADOW_STEP_SIZE);
        #else
        t += clamp(h, MIN_SHADOW_STEP_SIZE, MAX_SHADOW_STEP_SIZE);
        #endif

        if (res < 0.004 || t > tmax) break;
    }
    return clamp(res, 0., 1.);
}
#endif

#ifdef USE_AO
float calcAO(in float3 pos, in float3 nor)
{
    float occ = 0.;
    float sca = 1.;
    UNITY_LOOP
    for (int i = 0; i < 5; i++)
    {
        float h = 0.01 + 0.12 * float(i) / 4.;
        float2 res = sdf(pos + h * nor);
#ifdef USE_TRANSPARENCY
        occ += (h - res.x) * sca * getSampleAlpha(res.y);
#else
        occ += (h - res.x) * sca;
#endif
        sca *= 0.95;
        if (occ > 0.35) break;
    }
    return clamp(1. - 3. * occ, 0., 1.) * (0.5 + 0.5 * nor.y);
}
#endif

// http://iquilezles.org/www/articles/checkerfiltering/checkerfiltering.htm
float checkersGradBox(in float2 p, in float2 dpdx, in float2 dpdy)
{
    float2 w = abs(dpdx) + abs(dpdy) + 0.001;
    float2 i = 2. * (abs(frac((p - 0.5 * w) * 0.5) - 0.5) - abs(frac((p + 0.5 * w) * 0.5) - 0.5)) / w;
    return lerp(0.5 - 0.5 * i.x * i.y, 1., 1. - CHECKERBOX_INTENSITY);
}

float3 shadedColor(
    in float3 ro, in float3 rd, in float3 rdx, in float3 rdy, in float m, in float3 pos, in float3 nor)
{
    if (m < -0.5)
        return float3(0., 0., 0.);

    float3 col = code2color(m);
#ifdef USE_TRANSPARENCY
    float ks = (m >= 100.0) ? 2.5 : saturate(m / 10);
#else
    float ks = saturate(m / 10);
#endif

#ifdef USE_CHECKERBOARD
    if (m < 1.5)
    {
        nor = float3(0., 1., 0.);
        float3 dpdx = ro.y * (rd / rd.y - rdx / rdx.y);
        float3 dpdy = ro.y * (rd / rd.y - rdy / rdy.y);
        col = checkersGradBox(3. * pos.xz, 3. * dpdx.xz, 3. * dpdy.xz);
        col = 0.1 + col * 0.05;
        ks = 1.0;
    }
#endif

#ifdef USE_AO
    float occ = calcAO(pos, nor);
#elif defined (SDF_M_IS_OCCLUSION)
    float occ = m;
#else
    float occ = 0.;
#endif

    float3 lin = float3(0., 0., 0.);

#ifdef USE_SUN
    {
        float3 lig = SUN_DIR;
        float3 hal = normalize(lig - rd);
#ifdef USE_TRANSPARENCY
        float ndl = saturate(dot(nor, lig));
        float3 dif = float3(ndl, ndl, ndl);
    #ifdef USE_SUN_SDF
        if (ndl > 0.0001)
            dif *= calcSoftshadow(pos, lig, MIN_SHADOW_TRACE_T, MAX_SHADOW_TRACE_T, m);
    #endif
        float3 spe = float3(1., 1., 1.) * pow(saturate(dot(nor, hal)), 16.);
        spe *= dif;
        spe *= 0.04 + 0.96 * pow(saturate(1. - dot(hal, lig)), 5.);
        lin += col * 2.20 * dif * SUN_COLOR;
        lin += 5.00 * spe * SUN_COLOR * ks;
#else
        float dif = saturate(dot(nor, lig));
    #ifdef USE_SUN_SDF
        if (dif > 0.0001)
            dif *= calcSoftshadow(pos, lig, MIN_SHADOW_TRACE_T, MAX_SHADOW_TRACE_T);
    #endif
        float spe = pow(saturate(dot(nor, hal)), 16.);
        spe *= dif;
        spe *= 0.04 + 0.96 * pow(saturate(1. - dot(hal, lig)), 5.);
        lin += col * 2.20 * dif * SUN_COLOR;
        lin += 5.00 * spe * SUN_COLOR * ks;
#endif
    }
#endif

#ifdef USE_SKY_SHADOW
    {
        float3 ref = reflect(rd, nor);
        float dif = sqrt(clamp(0.5 + 0.5 * nor.y, 0., 1.));
        dif *= occ;
#ifdef USE_TRANSPARENCY
        float3 spe = float3(1., 1., 1.) * smoothstep(-0.2, 0.2, ref.y);
        spe *= dif;
        spe *= 0.04 + 0.96 * pow(clamp(1. + dot(nor, rd), 0., 1.), 5.);
        if (spe.x > 0.001)
            spe *= lerp(SKY_COLOR.x * calcSoftshadow(pos, ref, 0.005, MAX_SHADOW_TRACE_T, m), 1., 0.1);
        lin += col * 0.60 * dif * SKY_COLOR;
        lin += 1.0 * spe * SKY_COLOR * ks;
#else
        float spe = smoothstep(-0.2, 0.2, ref.y);
        spe *= dif;
        spe *= 0.04 + 0.96 * pow(clamp(1. + dot(nor, rd), 0., 1.), 5.);
        spe *= lerp(SKY_COLOR * calcSoftshadow(pos, ref, 0.005, MAX_SHADOW_TRACE_T), 1., 0.1);
        lin += col * 0.60 * dif * SKY_COLOR;
        lin += 1.0 * spe * SKY_COLOR * ks;
#endif
    }
#endif

    // back
    {
        float dif = clamp(dot(nor, normalize(float3(0.5, 0., 0.6))), 0., 1.) * clamp(1. - pos.y, 0., 1.);
        dif *= occ;
        lin += col * 0.6 * dif * float3(0.25, 0.25, 0.25);
    }
    // sss
    {
        float dif = pow(clamp(1. + dot(nor, rd), 0., 1.), 2.);
        dif *= occ;
        lin += col * 0.55 * dif * 1.;
    }

    col = lin;

#ifdef USE_FOG
    float depth = length(ro - pos);
    float tf = clamp(depth - FOG_START_DISTANCE, 0., depth);
    col = lerp(col, FOG_COLOR, 1. - exp(-FOG_FALLOFF * tf * tf * tf));
#endif

    return col;
}
#endif
