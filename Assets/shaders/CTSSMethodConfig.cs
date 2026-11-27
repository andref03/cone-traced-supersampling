using System;
using System.Collections.Generic;
using UnityEngine;

namespace shaders
{
    public enum TraversalMode
    {
        LegacySingle = 0,
        LegacyJump = 1,
        SkipMask = 2,
        InverseSdf = 3
    }

    public enum BitmaskMode
    {
        LegacyBreak = 0,
        FixedSpillover = 1,
        DynamicMult = 2
    }

    public enum ShadowMode
    {
        Opaque = 0,
        TranslucentScalar = 1,
        TranslucentColored = 2
    }

    [Serializable]
    public struct CTSSVariationPreset
    {
        public string name;
        public string keyword;
        public bool useCtss;
        public bool useSer;
        public bool useTransparency;
        public TraversalMode traversal;
        public BitmaskMode bitmask;
        public ShadowMode shadow;
        public int ssaaFactor;

        public static readonly string[] AllVariantKeywords =
        {
            "_CTSS_VAR_SPHERE_TRACE",
            "_CTSS_VAR_CTSS_ONLY",
            "_CTSS_VAR_CTSS_SER",
            "_CTSS_VAR_OLD_SINGLE_SKIP",
            "_CTSS_VAR_OLD_LEGACY_JUMP",
            "_CTSS_VAR_ABL_SKIP_BREAK_OPQ",
            "_CTSS_VAR_MID_SPILLOVER",
            "_CTSS_VAR_NEW_SKIP_DYNK_COL",
            "_CTSS_VAR_ABL_INVSDF_BREAK_OPQ",
            "_CTSS_VAR_ABL_INVSDF_SPILL_COL",
            "_CTSS_VAR_ABL_INVSDF_DYNK_OPQ",
            "_CTSS_VAR_NEW_INVSDF_DYNK_COL",
            "_CTSS_VAR_CUSTOM"
        };

        public static void ClearVariantKeywords(Material mat)
        {
            if (mat == null) return;
            for (int i = 0; i < AllVariantKeywords.Length; i++)
            {
                mat.DisableKeyword(AllVariantKeywords[i]);
            }
        }

        public void ApplyToMaterial(Material mat, int transparencyK)
        {
            if (mat == null) return;
            ClearVariantKeywords(mat);
            if (!string.IsNullOrEmpty(keyword))
            {
                mat.EnableKeyword(keyword);
            }

            if (mat.HasProperty("_USE_CTSS"))
                mat.SetFloat("_USE_CTSS", useCtss ? 1.0f : 0.0f);
            if (mat.HasProperty("_USE_SUBPIXEL_EDGE_RESOLVE"))
                mat.SetFloat("_USE_SUBPIXEL_EDGE_RESOLVE", useSer ? 1.0f : 0.0f);
            if (mat.HasProperty("_USE_TRANSPARENCY"))
                mat.SetFloat("_USE_TRANSPARENCY", useTransparency ? 1.0f : 0.0f);
            if (mat.HasProperty("_TRAVERSAL_MODE"))
                mat.SetInt("_TRAVERSAL_MODE", (int)traversal);
            if (mat.HasProperty("_BITMASK_MODE"))
                mat.SetInt("_BITMASK_MODE", (int)bitmask);
            if (mat.HasProperty("_SHADOW_MODE"))
                mat.SetInt("_SHADOW_MODE", (int)shadow);
            if (mat.HasProperty("_AA_FACTOR"))
                mat.SetInt("_AA_FACTOR", Mathf.Clamp(ssaaFactor, 1, 4));
            if (mat.HasProperty("_TRANSPARENCY_K"))
                mat.SetInt("_TRANSPARENCY_K", Mathf.Clamp(transparencyK, 2, 16));
        }

        public static CTSSVariationPreset[] BuildCatalog(bool isTransparentScene)
        {
            var list = new List<CTSSVariationPreset>
            {
                new CTSSVariationPreset
                {
                    name = "Sphere Tracing (1spp)",
                    keyword = "_CTSS_VAR_SPHERE_TRACE",
                    useCtss = false, useSer = false, useTransparency = false,
                    traversal = TraversalMode.SkipMask, bitmask = BitmaskMode.DynamicMult, shadow = ShadowMode.Opaque,
                    ssaaFactor = 1
                },
                new CTSSVariationPreset
                {
                    name = "CTSS Only (1spp)",
                    keyword = "_CTSS_VAR_CTSS_ONLY",
                    useCtss = true, useSer = false, useTransparency = false,
                    traversal = TraversalMode.SkipMask, bitmask = BitmaskMode.DynamicMult, shadow = ShadowMode.Opaque,
                    ssaaFactor = 1
                },
                new CTSSVariationPreset
                {
                    name = "CTSS + SER (1spp)",
                    keyword = "_CTSS_VAR_CTSS_SER",
                    useCtss = true, useSer = true, useTransparency = false,
                    traversal = TraversalMode.SkipMask, bitmask = BitmaskMode.DynamicMult, shadow = ShadowMode.Opaque,
                    ssaaFactor = 1
                }
            };

            if (isTransparentScene)
            {
                list.AddRange(new[]
                {
                    new CTSSVariationPreset
                    {
                        name = "Old: SingleSkip + Break + OpaqueShad",
                        keyword = "_CTSS_VAR_OLD_SINGLE_SKIP",
                        useCtss = true, useSer = true, useTransparency = true,
                        traversal = TraversalMode.LegacySingle, bitmask = BitmaskMode.LegacyBreak, shadow = ShadowMode.Opaque,
                        ssaaFactor = 1
                    },
                    new CTSSVariationPreset
                    {
                        name = "Old: LegacyJump(0.18) + Break + OpaqueShad",
                        keyword = "_CTSS_VAR_OLD_LEGACY_JUMP",
                        useCtss = true, useSer = true, useTransparency = true,
                        traversal = TraversalMode.LegacyJump, bitmask = BitmaskMode.LegacyBreak, shadow = ShadowMode.Opaque,
                        ssaaFactor = 1
                    },
                    new CTSSVariationPreset
                    {
                        name = "Abl: SkipMask + Break + OpaqueShad",
                        keyword = "_CTSS_VAR_ABL_SKIP_BREAK_OPQ",
                        useCtss = true, useSer = true, useTransparency = true,
                        traversal = TraversalMode.SkipMask, bitmask = BitmaskMode.LegacyBreak, shadow = ShadowMode.Opaque,
                        ssaaFactor = 1
                    },
                    new CTSSVariationPreset
                    {
                        name = "Mid: SkipMask + FixedSpillover + ScalarShad",
                        keyword = "_CTSS_VAR_MID_SPILLOVER",
                        useCtss = true, useSer = true, useTransparency = true,
                        traversal = TraversalMode.SkipMask, bitmask = BitmaskMode.FixedSpillover, shadow = ShadowMode.TranslucentScalar,
                        ssaaFactor = 1
                    },
                    new CTSSVariationPreset
                    {
                        name = "New: SkipMask + DynK + ColoredShad",
                        keyword = "_CTSS_VAR_NEW_SKIP_DYNK_COL",
                        useCtss = true, useSer = true, useTransparency = true,
                        traversal = TraversalMode.SkipMask, bitmask = BitmaskMode.DynamicMult, shadow = ShadowMode.TranslucentColored,
                        ssaaFactor = 1
                    },
                    new CTSSVariationPreset
                    {
                        name = "Abl: InvSDF + Break + OpaqueShad",
                        keyword = "_CTSS_VAR_ABL_INVSDF_BREAK_OPQ",
                        useCtss = true, useSer = true, useTransparency = true,
                        traversal = TraversalMode.InverseSdf, bitmask = BitmaskMode.LegacyBreak, shadow = ShadowMode.Opaque,
                        ssaaFactor = 1
                    },
                    new CTSSVariationPreset
                    {
                        name = "Abl: InvSDF + FixedSpill + ColoredShad",
                        keyword = "_CTSS_VAR_ABL_INVSDF_SPILL_COL",
                        useCtss = true, useSer = true, useTransparency = true,
                        traversal = TraversalMode.InverseSdf, bitmask = BitmaskMode.FixedSpillover, shadow = ShadowMode.TranslucentColored,
                        ssaaFactor = 1
                    },
                    new CTSSVariationPreset
                    {
                        name = "Abl: InvSDF + DynK + OpaqueShad",
                        keyword = "_CTSS_VAR_ABL_INVSDF_DYNK_OPQ",
                        useCtss = true, useSer = true, useTransparency = true,
                        traversal = TraversalMode.InverseSdf, bitmask = BitmaskMode.DynamicMult, shadow = ShadowMode.Opaque,
                        ssaaFactor = 1
                    },
                    new CTSSVariationPreset
                    {
                        name = "New: InvSDF + DynK + ColoredShad",
                        keyword = "_CTSS_VAR_NEW_INVSDF_DYNK_COL",
                        useCtss = true, useSer = true, useTransparency = true,
                        traversal = TraversalMode.InverseSdf, bitmask = BitmaskMode.DynamicMult, shadow = ShadowMode.TranslucentColored,
                        ssaaFactor = 1
                    }
                });
            }

            list.Add(new CTSSVariationPreset
            {
                name = "SSAA 2x2 (4spp)",
                keyword = "_CTSS_VAR_SPHERE_TRACE",
                useCtss = false, useSer = false, useTransparency = false,
                traversal = TraversalMode.SkipMask, bitmask = BitmaskMode.DynamicMult, shadow = ShadowMode.Opaque,
                ssaaFactor = 2
            });
            list.Add(new CTSSVariationPreset
            {
                name = "SSAA 4x4 (16spp)",
                keyword = "_CTSS_VAR_SPHERE_TRACE",
                useCtss = false, useSer = false, useTransparency = false,
                traversal = TraversalMode.SkipMask, bitmask = BitmaskMode.DynamicMult, shadow = ShadowMode.Opaque,
                ssaaFactor = 4
            });

            return list.ToArray();
        }

        public static string[] FormatPropertyLines(
            CTSSVariationPreset preset,
            Material mat,
            string sceneName,
            int width,
            int height,
            double? meanMs = null,
            double? fps = null,
            string timingSource = "Frame")
        {
            int kCfg = (mat != null && mat.HasProperty("_TRANSPARENCY_K")) ? mat.GetInt("_TRANSPARENCY_K") : 4;
            float a1 = (mat != null && mat.HasProperty("_TRANSPARENT_ALPHA_1")) ? mat.GetFloat("_TRANSPARENT_ALPHA_1") : 0f;
            float a2 = (mat != null && mat.HasProperty("_TRANSPARENT_ALPHA_2")) ? mat.GetFloat("_TRANSPARENT_ALPHA_2") : 0f;
            float a3 = (mat != null && mat.HasProperty("_TRANSPARENT_ALPHA_3")) ? mat.GetFloat("_TRANSPARENT_ALPHA_3") : 0f;
            int s1 = (mat != null && mat.HasProperty("_SHOW_TRANS_1") && mat.GetFloat("_SHOW_TRANS_1") > 0.5f) ? 1 : 0;
            int s2 = (mat != null && mat.HasProperty("_SHOW_TRANS_2") && mat.GetFloat("_SHOW_TRANS_2") > 0.5f) ? 1 : 0;
            int s3 = (mat != null && mat.HasProperty("_SHOW_TRANS_3") && mat.GetFloat("_SHOW_TRANS_3") > 0.5f) ? 1 : 0;

            string line1 = $"{preset.name} | Scene:{sceneName} | {width}x{height} | AA:{preset.ssaaFactor}x{preset.ssaaFactor} ({preset.ssaaFactor * preset.ssaaFactor}spp)";
            string line2 = $"Var:{preset.keyword} | CTSS:{(preset.useCtss ? "ON" : "OFF")} | SER:{(preset.useSer ? "ON" : "OFF")} | Transp:{(preset.useTransparency ? "ON" : "OFF")}";
            string line3 = $"Trav:{preset.traversal} | Mask:{preset.bitmask} | Shad:{preset.shadow} | K={kCfg}";
            string line4 = $"A1={a1:F2} A2={a2:F2} A3={a3:F2} | L=[{s1},{s2},{s3}]";
            if (meanMs.HasValue && fps.HasValue)
            {
                line4 += $" | {timingSource}: {meanMs.Value:F2} ms ({fps.Value:F1} FPS)";
            }

            return new[] { line1, line2, line3, line4 };
        }
    }
}
