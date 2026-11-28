Shader "Unlit/transparency_row"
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

        [Header(Layer Visibility Toggles)]
        [Toggle] _SHOW_TRANS_1 ("Show Glass 1 (Amber Box)", Float) = 1
        [Toggle] _SHOW_TRANS_2 ("Show Glass 2 (Cyan Sphere)", Float) = 1
        [Toggle] _SHOW_TRANS_3 ("Show Glass 3 (Magenta Box)", Float) = 1

        [Header(Transparency Settings)]
        [Toggle] _USE_CTSS ("Enable CTSS", Float) = 1
        [Toggle] _USE_TRANSPARENCY ("Enable Transparency (K-Bitmasks)", Float) = 1
        _TRANSPARENCY_K ("Transparency K Levels (2..16)", Int) = 6
        _TRANSPARENT_ALPHA_1 ("Glass 2 Cyan Opacity (ID 101)", Range(0.05, 0.95)) = 0.30
        _TRANSPARENT_ALPHA_2 ("Glass 1 Amber Opacity (ID 102)", Range(0.05, 0.95)) = 0.30
        _TRANSPARENT_ALPHA_3 ("Glass 3 Magenta Opacity (ID 103)", Range(0.05, 0.95)) = 0.30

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
        Tags { "RenderType"="Opaque" }
        LOD 100

        Pass
        {
            CGPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #define SCENE SCENE_TRANSPARENCY_ROW
            #include "utils/scene_entry.cginc"
            ENDCG
        }

        Pass
        {
            Name "CTSSInspect"
            CGPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #pragma target 4.5
            #define CTSS_INSPECT_PASS 1
            #define SCENE SCENE_TRANSPARENCY_ROW
            #include "utils/scene_entry.cginc"
            ENDCG
        }
    }
}

