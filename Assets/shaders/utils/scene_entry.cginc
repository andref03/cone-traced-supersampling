#ifndef SCENE_ENTRY_H
#define SCENE_ENTRY_H

#include "vertex_fragment.cginc"
#include "scenes.cginc"

#if SCENE == SCENE_SPONZA
    #include "shading_defs.cginc"
    #undef SHADOWS_USE_VBBOX
    #undef SUN_DIR
    #define SUN_DIR normalize(float3(-0.1, 1.0, 0.75))
    #undef SUN_COLOR
    #define SUN_COLOR float3(1.0, 1.0, 1.0)
    #define FOCAL_LENGTH 2.5
#elif SCENE == SCENE_GRID_BOX
    #include "shading_defs.cginc"
    #undef SUN_DIR
    #define SUN_DIR normalize(float3(0.5, 0.4, -0.6))
    #define FOCAL_LENGTH 6.0
#elif SCENE == SCENE_PRIMITIVES
    #include "shading_defs.cginc"
    #undef FOG_FALLOFF
    #define FOG_FALLOFF 0.0001
    #undef FOG_START_DISTANCE
    #define FOG_START_DISTANCE 1.0
    #define FOCAL_LENGTH 3.5
#else
    // Transparency scenes (2, 8, 9, 11)
    #include "shading_defs.cginc"
    #undef FOG_FALLOFF
    #define FOG_FALLOFF 0.0001
    #undef FOG_START_DISTANCE
    #define FOG_START_DISTANCE 1.0
    #define FOCAL_LENGTH 3.5
#endif

#include "render.cginc"

float4 _MousePos;

float4 mainImage(in float2 pixel)
{
    float time = 32.0 + _Time.y * 0.25;
    float speed = (SCENE == SCENE_SPONZA) ? 0.05 : _CAMERA_SPEED;
    float spin = (SCENE == SCENE_SPONZA) ? 0.025 : _CAMERA_SPIN;
    float t = (0.5 + 0.5 * sin(2.0 * 6.28 * speed * time)) * clamp(spin, 0.0, 1.0);
    if (_CAMERA_STATIC)
        t *= 0.0;

    float2 mo;
    float3 ta;
    float3 ro;

#if SCENE == SCENE_PRIMITIVES
    mo = _MousePos.xy + float2(0.4, 0.2);
    ta = float3(0.5, 0.1, -0.8);
    ro = ta + 5.0 * float3(sin(6.28 * (mo.x + t)), 1.0 * mo.y, cos(6.28 * (mo.x + t)));
#elif SCENE == SCENE_TRANSPARENCY
    mo = _MousePos.xy + float2(0.4, 0.25);
    ta = float3(0.0, 0.45, 0.40);
    ro = ta + 4.2 * float3(sin(6.28 * (mo.x + t)), 0.9 * mo.y + 0.2, cos(6.28 * (mo.x + t)));
#elif SCENE == SCENE_SPONZA
    mo = _MousePos.xy + float2(-0.05, 0.15);
    ta = float3(-1.5, 0.5, 13.5);
    ro = ta + 0.1 * float3(0.1 + sin(6.28 * (mo.x + t)), -0.1 - 1.0 * mo.y, cos(6.28 * (mo.x + t)));
#elif SCENE == SCENE_GRID_BOX
    mo = _MousePos.xy + float2(0.4, 0.05);
    ta = float3(2.0, 0.15, 1.6);
    ro = ta + 5.0 * float3(1.0 - sin(6.28 * (mo.x + t)), 0.1 + 2.0 * mo.y, cos(6.28 * (mo.x + t)));
#elif SCENE == SCENE_TRANSPARENCY_LAYERS
    mo = _MousePos.xy + float2(0.4, 0.25);
    ta = float3(0.0, 0.42, 0.50);
    ro = ta + 4.2 * float3(sin(6.28 * (mo.x + t)), 0.9 * mo.y + 0.2, cos(6.28 * (mo.x + t)));
#elif SCENE == SCENE_TRANSPARENCY_ROW
    mo = _MousePos.xy + float2(0.38, 0.22);
    ta = float3(0.0, 0.42, 0.60);
    ro = ta + 4.6 * float3(sin(6.28 * (mo.x + t)), 0.85 * mo.y + 0.15, cos(6.28 * (mo.x + t)));
#else
    mo = _MousePos.xy + float2(0.34, 0.22);
    ta = float3(0.0, 0.42, 0.40);
    ro = ta + 5.8 * float3(sin(6.28 * (mo.x + t)), 0.85 * mo.y + 0.15, cos(6.28 * (mo.x + t)));
#endif

    float tan_theta = 2.0 * PIXEL_SIZE_MULT / CTSS_SCREEN_Y / FOCAL_LENGTH;

#ifdef CTSS_INSPECT_PASS
    return inspectPixelOutput(_gInspectSlotUV, pixel, ro, ta, tan_theta, FOCAL_LENGTH);
#else
    float3 col = pixelColor(pixel, ro, ta, tan_theta, FOCAL_LENGTH);
    return float4(col, 1.0);
#endif
}

#endif
