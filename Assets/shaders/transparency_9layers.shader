Shader "Unlit/transparency_9layers"
{
    Properties
    {
        _MainTex ("Texture", 2D) = "white" {}
        _MousePos ("MousePos", Vector) = (0.,0.,0.,0.)

        _AA_FACTOR ("AA factor N for NxN grid (1x1, 2x2, 4x4)", Int) = 1
        _MAX_RAYMARCH_STEPS ("Sphere Tracing Max Steps", Int) = 2048

        [Toggle] _CAMERA_STATIC("Static camera", Float) = 1
        _CAMERA_SPEED ("CAMERA_SPEED", Range(0.0001, 1.0)) = 0.05
        _CAMERA_SPIN ("CAMERA_SPIN", Range(0.0001, 1.0)) = 0.025

        [Header(Transparency Settings)]
        _TRANSPARENCY_K ("Transparency K Levels (2..16)", Int) = 8
        _TRANSPARENCY_K_MAX ("Transparency K Max (2..16)", Int) = 16

        [Header(Subpixel Edge Resolve)]
        _SUBPIXEL_EDGE_RESOLVE_CONE_MULT ("SER_CONE_MULT", Range(0.01, 10.0)) = 1.0
        _SUBPIXEL_EDGE_RESOLVE_CONE_MULT_COS ("SER_CONE_MULT_COS", Range(0.01, 10.0)) = 2.0
        _SUBPIXEL_EDGE_RESOLVE_COSSIM_THRESHOLD_MAX ("SER_COSSIM_THRESHOLD_MAX", Range(0.0, 1.0)) = 0.999
        _SUBPIXEL_EDGE_RESOLVE_COSSIM_THRESHOLD_MIN ("SER_COSSIM_THRESHOLD_MIN", Range(0.0, 1.0)) = 0.8
        _SUBPIXEL_EDGE_RESOLVE_CURVATURE_THRESHOLD ("SER_CURVATURE_THRESHOLD", Range(0.0, 0.01)) = 0.00001
        [Toggle] _SUBPIXEL_EDGE_RESOLVE_TWO_PLANE_INTERSECTION ("Resolve subpixel plane-plane intersection", Float) = 1
    }
    SubShader
    {
        Tags { "RenderType"="Opaque" }
        LOD 100

        Pass
        {
            CGPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #pragma target 5.0
            #pragma multi_compile _CTSS_MODE_TRANSP _CTSS_MODE_CTSS_SER _CTSS_MODE_CTSS _CTSS_MODE_ST

            #include "utils/vertex_fragment.cginc"

            #include "utils/scenes.cginc"
            #define SCENE SCENE_TRANSPARENCY_9LAYERS
            #define CTSS_NUM_SAMPLES 12
            #define MAX_K_MASKS 16

            #include "utils/shading_defs.cginc"
            #undef FOG_FALLOFF
            #define FOG_FALLOFF 0.0001
            #undef FOG_START_DISTANCE
            #define FOG_START_DISTANCE 1.0

            #include "utils/render.cginc"

            #define FOCAL_LENGTH 3.5

            float4 _MousePos;

            float4 mainImage(in float2 pixel)
            {
                float time = 32.0 + _Time.y * 0.25;
                float t = (0.5 + 0.5 * sin(2.0 * 6.28 * _CAMERA_SPEED * time)) * clamp(_CAMERA_SPIN, 0.0, 1.0);
                if (_CAMERA_STATIC)
                    t *= 0.0;

                float2 mo = _MousePos.xy + float2(0.34, 0.22);
                float3 ta = float3(0.0, 0.42, 0.55);
                float3 ro = ta + 8.0 * float3(sin(6.28 * (mo.x + t)), 0.85 * mo.y + 0.15, cos(6.28 * (mo.x + t)));

                float tan_theta = 2.0 * PIXEL_SIZE_MULT / _ScreenParams.y / FOCAL_LENGTH;
                float3 col = pixelColor(pixel, ro, ta, tan_theta, FOCAL_LENGTH);
                return float4(col, 1.0);
            }
            ENDCG
        }
    }
}
