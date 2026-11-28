Shader "Unlit/transparency_layers"
{
    Properties
    {
        _MainTex ("Texture", 2D) = "white" {}
        _MousePos ("MousePos", Vector) = (0.,0.,0.,0.)
        
        _AA_FACTOR ("AA factor N for NxN grid (supported 1x1, 2x2, 3x3)", Int) = 1
        _MAX_RAYMARCH_STEPS ("Sphere Tracing Max Steps", Int) = 2048

        [Toggle] _CAMERA_STATIC("Static camera", Float) = 1
        _CAMERA_SPEED ("CAMERA_SPEED", Range(0.0001, 1.0)) = 0.05
        _CAMERA_SPIN ("CAMERA_SPIN", Range(0.0001, 1.0)) = 0.025

        [Header(Transparency Settings)]
        [Toggle] _USE_CTSS ("Enable CTSS", Float) = 1
        [Toggle] _USE_TRANSPARENCY ("Enable Transparency (K-Bitmasks)", Float) = 1
        _TRANSPARENCY_K ("Transparency K Levels (2..16)", Int) = 4
        _TRANSPARENT_ALPHA_1 ("Glass Sphere Opacity (ID 101)", Range(0.05, 0.95)) = 0.35
        _TRANSPARENT_ALPHA_2 ("Glass Box Opacity (ID 102)", Range(0.05, 0.95)) = 0.35

        [Header(Modular Strategy Modes (Custom Variant))]
        _TRAVERSAL_MODE ("Traversal (0:Single 1:Jump 2:Skip 3:InvSDF)", Int) = 3
        _BITMASK_MODE ("Bitmask (0:Break 1:Spillover 2:DynMult)", Int) = 2
        _SHADOW_MODE ("Shadow (0:Opaque 1:Scalar 2:Colored)", Int) = 2

        [Header(Subpixel Edge Resolve)]
        [Toggle] _USE_SUBPIXEL_EDGE_RESOLVE ("Use SER", Float) = 1
        _SUBPIXEL_EDGE_RESOLVE_CONE_MULT ("SER_CONE_MULT", Range(0.01, 10.0)) = 1.0
        _SUBPIXEL_EDGE_RESOLVE_CONE_MULT_COS ("SER_CONE_MULT_COS", Range(0.01, 10.0)) = 2.0
        _SUBPIXEL_EDGE_RESOLVE_COSSIM_THRESHOLD_MAX ("SER_COSSIM_THRESHOLD_MAX", Range(0.0, 1.0)) = 0.999
        _SUBPIXEL_EDGE_RESOLVE_COSSIM_THRESHOLD_MIN ("SER_COSSIM_THRESHOLD_MIN", Range(0.0, 1.0)) = 0.8
        _SUBPIXEL_EDGE_RESOLVE_CURVATURE_THRESHOLD ("SER_CURVATURE_THRESHOLD", Range(0.0, 0.01)) = 0.00001
        [Toggle] _SUBPIXEL_EDGE_RESOLVE_TWO_PLANE_INTERSECTION ("Resolve subpixel plane-plane intersection", Float) = 1
    }
    SubShader
    {
        Tags
        {
            "RenderType"="Opaque"
        }
        LOD 100

        Pass
        {
            CGPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #pragma multi_compile _CTSS_VAR_INVSDF_DYNK _CTSS_VAR_SPHERE_TRACE _CTSS_VAR_CTSS_ONLY _CTSS_VAR_CTSS_SER _CTSS_VAR_SINGLE_BREAK _CTSS_VAR_SINGLE_SPILL _CTSS_VAR_SINGLE_DYNK _CTSS_VAR_JUMP_BREAK _CTSS_VAR_JUMP_SPILL _CTSS_VAR_JUMP_DYNK _CTSS_VAR_SKIP_BREAK _CTSS_VAR_SKIP_SPILL _CTSS_VAR_SKIP_DYNK _CTSS_VAR_SKIPBORDER_BREAK _CTSS_VAR_SKIPBORDER_SPILL _CTSS_VAR_SKIPBORDER_DYNK _CTSS_VAR_INVSDF_BREAK _CTSS_VAR_INVSDF_SPILL _CTSS_VAR_CUSTOM

            // vertex and fragment shaders
            #include "utils/vertex_fragment.cginc"

            #include "utils/scenes.cginc"
            #define SCENE SCENE_TRANSPARENCY_LAYERS

            #include "utils/shading_defs.cginc"
            #undef FOG_FALLOFF
            #define FOG_FALLOFF 0.0001
            #undef FOG_START_DISTANCE
            #define FOG_START_DISTANCE 1.

            #include "utils/render.cginc"

            // define a focal length for this scene
            #define FOCAL_LENGTH 3.5

            //------------------------------------------------------------------

            float4 _MousePos;

            float4 mainImage(in float2 pixel)
            {
                float time = 32.0 + _Time.y * 0.25;
                float t = (0.5 + 0.5 * sin(2. * 6.28 * _CAMERA_SPEED * time)) * clamp(_CAMERA_SPIN, 0., 1.);
                if (_CAMERA_STATIC)
                    t *= 0.0;

                float2 mo = _MousePos.xy + float2(0.4, 0.25);

                float3 ta = float3(0.0, 0.42, 0.50);
                float3 ro = ta + 4.2 * float3(sin(6.28 * (mo.x + t)), 0.9 * mo.y + 0.2, cos(6.28 * (mo.x + t)));

                float tan_theta = 2. * PIXEL_SIZE_MULT / _ScreenParams.y / FOCAL_LENGTH;

                // render with CTSS + SER + Multi-layer Transparency
                float3 col = pixelColor(pixel, ro, ta, tan_theta, FOCAL_LENGTH);

                return float4(col, 1.0);
            }

            ENDCG
        }
    }
}

