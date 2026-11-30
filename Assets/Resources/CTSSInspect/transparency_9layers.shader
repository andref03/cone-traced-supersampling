Shader "Hidden/CTSSInspect/transparency_9layers"
{
    Properties
    {
        _TRANSPARENCY_K ("Transparency K Base", Int) = 8
        _TRANSPARENCY_K_MAX ("Transparency K Max", Int) = 16
    }
    SubShader
    {
        Cull Off ZWrite Off ZTest Always
        Pass
        {
            CGPROGRAM
            #pragma vertex inspectVert
            #pragma fragment inspectFrag
            #pragma target 5.0
            #pragma multi_compile _CTSS_MODE_TRANSP _CTSS_MODE_CTSS_SER _CTSS_MODE_CTSS _CTSS_MODE_ST

            #include "../../shaders/utils/scenes.cginc"
            #define SCENE SCENE_TRANSPARENCY_9LAYERS
            #define CTSS_NUM_SAMPLES 12
            #define MAX_K_MASKS 16

            #include "../../shaders/utils/shading_defs.cginc"
            #undef FOG_FALLOFF
            #define FOG_FALLOFF 0.0001
            #undef FOG_START_DISTANCE
            #define FOG_START_DISTANCE 1.0

            #include "../../shaders/utils/pixel_inspect.cginc"

            float4 inspectFrag(inspect_v_out i) : SV_Target
            {
                float time = 32.0 + _Time.y * 0.25;
                float t = (0.5 + 0.5 * sin(2.0 * 6.28 * _CAMERA_SPEED * time)) * clamp(_CAMERA_SPIN, 0.0, 1.0);
                if (_CAMERA_STATIC) t *= 0.0;

                float2 mo = _MousePos.xy + float2(0.34, 0.22);
                float3 ta = float3(0.0, 0.42, 0.55);
                float3 ro = ta + 8.0 * float3(sin(6.28 * (mo.x + t)), 0.85 * mo.y + 0.15, cos(6.28 * (mo.x + t)));
                return inspectCTSSPixel(i.uv, ro, ta, 3.5);
            }
            ENDCG
        }
    }
}
