#ifndef SHADING_H
#define SHADING_H

#include "sdf.cginc"
#include "shading_defs.cginc"

float getSampleAlpha(float id)
{
    if (_USE_TRANSPARENCY < 0.5)
        return 1.0;
    if (abs(id - 101.0) < 0.1)
        return clamp(_TRANSPARENT_ALPHA_1, 0.05, 0.95);
    if (abs(id - 102.0) < 0.1)
        return clamp(_TRANSPARENT_ALPHA_2, 0.05, 0.95);
    if (abs(id - 103.0) < 0.1)
        return clamp(_TRANSPARENT_ALPHA_3, 0.05, 0.95);
    return 1.0;
}

bool isTransparentSample(float id)
{
    return (_USE_TRANSPARENCY > 0.5) && (id >= 100.0 && id <= 110.0);
}

float3 code2color( const in float m )
{
    if (abs(m - 15.0) < 0.1) return float3(0.95, 0.15, 0.15); // Opaque Red Sphere
    if (abs(m - 25.0) < 0.1) return float3(0.95, 0.75, 0.12); // Opaque Gold Torus
    if (abs(m - 35.0) < 0.1) return float3(0.15, 0.40, 0.95); // Opaque Blue Box
    if (abs(m - 101.0) < 0.1) return float3(0.18, 0.82, 0.95); // Cyan Glass
    if (abs(m - 102.0) < 0.1) return float3(0.95, 0.55, 0.18); // Amber Glass
    if (abs(m - 103.0) < 0.1) return float3(0.95, 0.20, 0.75); // Magenta Glass
    return 0.2 + 0.2 * sin(m * 2. + float3(0., 1., 2.));
}

float3 transparentShadowFilter(float id, float penumbra)
{
    float alpha = getSampleAlpha(id);
    float3 atten = lerp(float3(1.0, 1.0, 1.0), code2color(id), sqrt(alpha)) * (1.0 - alpha);
    return lerp(atten, float3(1.0, 1.0, 1.0), penumbra);
}

// http://iquilezles.org/www/articles/rmshadows/rmshadows.htm
float3 calcSoftshadow(in float3 ro, in float3 rd, in float mint, in float tmax, in float selfId)
{
    if (_USE_TRANSPARENCY < 0.5)
    {
        float res = 1.;
        float t = mint;
        for (int i = 0; i < MAX_SHADOW_STEPS; i++)
        {
            float3 p = ro + rd * t;
            float h = sdf(p).x;
            float s = clamp(8. * h / t, 0., 1.);
            res = min(res, s * s * (3. - 2. * s));

            #ifdef GRID
            float d2cell = abs(sd2dBox(opRep(p, GRID).xz, 0.5*GRID.xz));
            t += clamp(sign(h.x) * min(max(d2cell, 0.01), abs(h.x)), MIN_SHADOW_STEP_SIZE, MAX_SHADOW_STEP_SIZE); // mod for grid
            #else
            t += clamp(h, MIN_SHADOW_STEP_SIZE, MAX_SHADOW_STEP_SIZE);
            #endif

            if (res < 0.004 || t > tmax) break;
        }
        float r = clamp(res, 0., 1.);
        return float3(r, r, r);
    }

    float opaqueRes = 1.;
    float transMin1 = 1.; // ID 102
    float transMin2 = 1.; // ID 101
    float transMin3 = 1.; // ID 103
    bool skip1 = isTransparentSample(selfId) && (abs(selfId - 102.0) < 0.1);
    bool skip2 = isTransparentSample(selfId) && (abs(selfId - 101.0) < 0.1);
    bool skip3 = isTransparentSample(selfId) && (abs(selfId - 103.0) < 0.1);

    float t = mint;
    for (int i = 0; i < MAX_SHADOW_STEPS; i++)
    {
        float3 p = ro + rd * t;
        float2 h = querySDF(p, skip1, skip2, skip3);
        float s = clamp(8. * h.x / t, 0., 1.);
        float penumbra = s * s * (3. - 2. * s);
        bool didSkip = false;

        if (isTransparentSample(h.y))
        {
            if (abs(h.y - 102.0) < 0.1)
            {
                transMin1 = min(transMin1, penumbra);
                if (h.x <= 0.0) { skip1 = true; didSkip = true; }
            }
            else if (abs(h.y - 101.0) < 0.1)
            {
                transMin2 = min(transMin2, penumbra);
                if (h.x <= 0.0) { skip2 = true; didSkip = true; }
            }
            else if (abs(h.y - 103.0) < 0.1)
            {
                transMin3 = min(transMin3, penumbra);
                if (h.x <= 0.0) { skip3 = true; didSkip = true; }
            }
            else
            {
                skip1 = true;
                skip2 = true;
                skip3 = true;
                t += MIN_SHADOW_STEP_SIZE;
                didSkip = true;
            }
        }
        else
        {
            opaqueRes = min(opaqueRes, penumbra);
            if (opaqueRes < 0.004) break;
        }

        if (!didSkip)
        {
            #ifdef GRID
            float d2cell = abs(sd2dBox(opRep(p, GRID).xz, 0.5*GRID.xz));
            t += clamp(sign(h.x) * min(max(d2cell, 0.01), abs(h.x)), MIN_SHADOW_STEP_SIZE, MAX_SHADOW_STEP_SIZE); // mod for grid
            #else
            t += clamp(h.x, MIN_SHADOW_STEP_SIZE, MAX_SHADOW_STEP_SIZE);
            #endif
        }

        if (t > tmax) break;
    }

    float3 totalTrans = float3(opaqueRes, opaqueRes, opaqueRes);
    totalTrans *= transparentShadowFilter(102.0, transMin1);
    totalTrans *= transparentShadowFilter(101.0, transMin2);
    totalTrans *= transparentShadowFilter(103.0, transMin3);
    return clamp(totalTrans, 0., 1.);
}

#ifdef USE_AO
float calcAO(in float3 pos, in float3 nor)
{
    float occ = 0.;
    float sca = 1.;
    for (int i = 0; i < 5; i++)
    {
        float h = 0.01 + 0.12 * float(i) / 4.;
        float2 res = sdf(pos + h * nor);
        occ += (h - res.x) * sca * getSampleAlpha(res.y);
        sca *= 0.95;
        if (occ > 0.35) break;
    }
    return clamp(1. - 3. * occ, 0., 1.) * (0.5 + 0.5 * nor.y);
}
#endif

// http://iquilezles.org/www/articles/checkerfiltering/checkerfiltering.htm
float checkersGradBox(in float2 p, in float2 dpdx, in float2 dpdy)
{
    // filter kernel
    float2 w = abs(dpdx) + abs(dpdy) + 0.001;
    // analytical integral (box filter)
    float2 i = 2. * (abs(frac((p - 0.5 * w) * 0.5) - 0.5) - abs(frac((p + 0.5 * w) * 0.5) - 0.5)) / w;
    // xor pattern
    return lerp(0.5 - 0.5 * i.x * i.y, 1., 1. - CHECKERBOX_INTENSITY);
    // return 1.;
}

float3 shadedColor(
    in float3 ro, in float3 rd, in float3 rdx, in float3 rdy, in float m, in float3 pos, in float3 nor)
{
    // no hit
    if (m < -0.5)
        return float3(0., 0., 0.);

    float3 col = code2color(m);
    float ks = (m >= 100.0) ? 2.5 : saturate(m / 10);

#ifdef USE_CHECKERBOARD
    if (m < 1.5)
    {
        // floor
        nor = float3(0., 1., 0.);
        // checker grad pattern
        // project pixel footprint into the plane
        float3 dpdx = ro.y * (rd / rd.y - rdx / rdx.y);
        float3 dpdy = ro.y * (rd / rd.y - rdy / rdy.y);
        col = checkersGradBox(3. * pos.xz, 3. * dpdx.xz, 3. * dpdy.xz);
        col = 0.1 + col * 0.05;
        ks = 1.0;
    }
#endif

#ifdef USE_AO
    // lighting
    float occ = calcAO(pos, nor);
#elif defined (SDF_M_IS_OCCLUSION)
    float occ = m;
#else
    float occ = 0.;
#endif

    float3 lin = float3(0., 0., 0.);

#ifdef USE_SUN
    // sun
    {
        float3 lig = SUN_DIR;
        float3 hal = normalize(lig - rd);
        float ndl = saturate(dot(nor, lig));
        float3 dif = float3(ndl, ndl, ndl);
#ifdef USE_SUN_SDF
        if( ndl>0.0001 )
            dif *= calcSoftshadow(pos, lig, MIN_SHADOW_TRACE_T, MAX_SHADOW_TRACE_T, m);
#endif
        float3 spe = float3(1., 1., 1.) * pow(saturate(dot(nor, hal)), 16.);
        spe *= dif;
        spe *= 0.04 + 0.96 * pow(saturate(1. - dot(hal, lig)), 5.);
        lin += col * 2.20 * dif * SUN_COLOR;
        lin += 5.00 * spe * SUN_COLOR * ks;
    }
#endif

#ifdef USE_SKY_SHADOW
    // sky
    {
        float3 ref = reflect(rd, nor);
        float dif = sqrt(clamp(0.5 + 0.5 * nor.y, 0., 1.));
        dif *= occ;
        float3 spe = float3(1., 1., 1.) * smoothstep(-0.2, 0.2, ref.y);
        spe *= dif;
        spe *= 0.04 + 0.96 * pow(clamp(1. + dot(nor, rd), 0., 1.), 5.);
        //if( spe>0.001 )
        spe *= lerp(SKY_COLOR * calcSoftshadow(pos, ref, 0.005, MAX_SHADOW_TRACE_T, m), 1., 0.1);
        lin += col * 0.60 * dif * SKY_COLOR;
        lin += 1.0 * spe * SKY_COLOR * ks;
    }
#endif

    // back
    {
        float dif = clamp(dot(nor, normalize(float3(0.5, 0., 0.6))), 0., 1.) * clamp(
            1. - pos.y, 0., 1.);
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
    // fog
    float depth = length(ro - pos);
    float tf = clamp(depth - FOG_START_DISTANCE, 0., depth);
    col = lerp(col, FOG_COLOR, 1. - exp(-FOG_FALLOFF * tf * tf * tf));
#endif

    return col;
}
#endif
