Shader "Unlit/primitives"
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

        _SUBPIXEL_EDGE_RESOLVE_CONE_MULT ("SER_CONE_MULT", Range(0.01, 10.0)) = 1.0
        _SUBPIXEL_EDGE_RESOLVE_CONE_MULT_COS ("SER_CONE_MULT_COS", Range(0.01, 10.0)) = 2.0
        _SUBPIXEL_EDGE_RESOLVE_COSSIM_THRESHOLD_MAX ("SER_COSSIM_THRESHOLD_MAX", Range(0.0, 1.0)) = 0.999
        _SUBPIXEL_EDGE_RESOLVE_COSSIM_THRESHOLD_MIN ("SER_COSSIM_THRESHOLD_MIN", Range(0.0, 1.0)) = 0.8
        _SUBPIXEL_EDGE_RESOLVE_CURVATURE_THRESHOLD ("SER_CURVATURE_THRESHOLD", Range(0.0, 0.01)) = 0.00001

        [Header(Transparency Settings)]
        [Toggle] _USE_TRANSPARENCY ("Enable Transparency (K-Bitmasks)", Float) = 0
        _TRANSPARENCY_K ("Transparency K Levels", Int) = 4
        _TRANSPARENT_ALPHA_1 ("Glass Alpha 1", Range(0.05, 0.95)) = 0.45
        _TRANSPARENT_ALPHA_2 ("Glass Alpha 2", Range(0.05, 0.95)) = 0.55

        [Toggle] _USE_CTSS ("Enable CTSS", Float) = 1
        [Toggle] _USE_SUBPIXEL_EDGE_RESOLVE ("Use SER", Float) = 1
        [Toggle] _SUBPIXEL_EDGE_RESOLVE_TWO_PLANE_INTERSECTION ("Resolve subpixel plane-plane intersection visibility", Float) = 1

        [Toggle] _DEBUG_SUBPIXEL_EDGE_RESOLVE_WEIGHT ("DEBUG WEIGHT", Float) = 0
        [Toggle] _DEBUG_SUBPIXEL_EDGE_RESOLVE_COSSIM ("DEBUG COSSIM", Float) = 0
        [Toggle] _DEBUG_SUBPIXEL_EDGE_RESOLVE_DIRECTION ("DEBUG DIRECTION", Float) = 0
        [Toggle] _DEBUG_SUBPIXEL_EDGE_RESOLVE_CURVATURE ("DEBUG CURVATURE", Float) = 0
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
            #define SCENE SCENE_PRIMITIVES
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
            #define SCENE SCENE_PRIMITIVES
            #include "utils/scene_entry.cginc"
            ENDCG
        }
    }
}
