#ifndef VERTEX_H
#define VERTEX_H

#include "UnityCG.cginc"

struct v_in
{
    float4 vertex : POSITION;
    float2 uv : TEXCOORD0;
};

struct v_out
{
    float2 pixel : TEXCOORD0;
    UNITY_FOG_COORDS(1)
    float4 vertex : SV_POSITION;
};

float4 mainImage(in float2 pixel);

sampler2D _MainTex;
float4 _MainTex_ST;

#ifdef CTSS_INSPECT_PASS
uniform float4 _INSPECT_PIXEL;
uniform float4 _INSPECT_SCREEN;
static float2 _gInspectSlotUV;
#endif

v_out vert(v_in v)
{
    v_out o;
    o.vertex = UnityObjectToClipPos(v.vertex);
#ifdef CTSS_INSPECT_PASS
    o.pixel = v.uv;
#else
    o.pixel = ComputeScreenPos(o.vertex) * _ScreenParams.xy;
#endif
    UNITY_TRANSFER_FOG(o, o.vertex);
    return o;
}

#ifdef CTSS_INSPECT_PASS
float4 frag(v_out i) : SV_Target
{
    _gInspectSlotUV = i.pixel;
    return mainImage(_INSPECT_PIXEL.xy);
}
#else
float4 frag(v_out i) : SV_Target
{
    float4 col = mainImage(i.pixel);
    return col;
}
#endif

#endif
