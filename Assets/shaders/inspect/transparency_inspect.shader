Shader "Hidden/CTSSInspect/transparency"
{
    SubShader
    {
        Tags { "RenderType"="Opaque" }
        Pass
        {
            CGPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #pragma target 4.5
            #define CTSS_INSPECT_PASS 1
            #define SCENE SCENE_TRANSPARENCY
            #include "../utils/scene_entry.cginc"
            ENDCG
        }
    }
}
