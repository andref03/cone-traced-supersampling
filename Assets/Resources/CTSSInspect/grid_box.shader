Shader "Hidden/CTSSInspect/grid_box"
{
    SubShader
    {
        Cull Off ZWrite Off ZTest Always
        Pass
        {
            CGPROGRAM
            #pragma vertex inspectVert
            #pragma fragment inspectFrag
            #pragma target 5.0
            #pragma multi_compile _CTSS_MODE_CTSS_SER _CTSS_MODE_CTSS _CTSS_MODE_ST

            #include "../../shaders/utils/scenes.cginc"
            #define SCENE SCENE_GRID_BOX

            #include "../../shaders/utils/shading_defs.cginc"
            #undef SUN_DIR
            #define SUN_DIR normalize(float3(0.5, 0.4, -0.6))

            #include "../../shaders/utils/pixel_inspect.cginc"

            float4 inspectFrag(inspect_v_out i) : SV_Target
            {
                float time = 32.0 + _Time.y * 0.25;
                float t = (0.5 + 0.5 * sin(2.0 * 6.28 * _CAMERA_SPEED * time)) * clamp(_CAMERA_SPIN, 0.0, 1.0);
                if (_CAMERA_STATIC) t *= 0.0;

                float2 mo = _MousePos.xy + float2(0.4, 0.05);
                float3 ta = float3(2.0, 0.15, 1.6);
                float3 ro = ta + 5.0 * float3(1.0 - sin(6.28 * (mo.x + t)), 0.1 + 2.0 * mo.y, cos(6.28 * (mo.x + t)));
                return inspectCTSSPixel(i.uv, ro, ta, 6.0);
            }
            ENDCG
        }
    }
}
