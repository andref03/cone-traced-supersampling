using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Text;
using UnityEditor;
using UnityEngine;
using shaders;
using Debug = UnityEngine.Debug;

public static class CTSSCliBenchmark
{
    private struct ModeSpec
    {
        public string label;
        public string keyword;
        public int aa;
    }

    [MenuItem("CTSS/Run Headless 720p Benchmark (Prim + Row + 9Layers)")]
    public static void RunDefault720p()
    {
        RunSuite(new[] { "Unlit/primitives", "Unlit/transparency_row", "Unlit/transparency_9layers" }, 1280, 720);
    }

    public static void RunAll720p()
    {
        RunSuite(new[]
        {
            "Unlit/primitives",
            "Unlit/transparency",
            "Unlit/sponza",
            "Unlit/grid_box",
            "Unlit/transparency_layers",
            "Unlit/transparency_row",
            "Unlit/transparency_9layers"
        }, 1280, 720);
    }

    private static ModeSpec[] GetModes(bool isTrans)
    {
        if (isTrans)
        {
            return new[]
            {
                new ModeSpec { label = "SphereTrace (1spp)",   keyword = Controller.KW_ST,       aa = 1 },
                new ModeSpec { label = "CTSS Only (1spp)",     keyword = Controller.KW_CTSS,     aa = 1 },
                new ModeSpec { label = "CTSS + SER (1spp)",    keyword = Controller.KW_CTSS_SER, aa = 1 },
                new ModeSpec { label = "CTSS + Transp (1spp)", keyword = Controller.KW_TRANSP,   aa = 1 },
                new ModeSpec { label = "SSAA 2x2 (4spp)",      keyword = Controller.KW_ST,       aa = 2 },
                new ModeSpec { label = "SSAA 4x4 (16spp)",     keyword = Controller.KW_ST,       aa = 4 },
            };
        }
        return new[]
        {
            new ModeSpec { label = "SphereTrace (1spp)", keyword = Controller.KW_ST,       aa = 1 },
            new ModeSpec { label = "CTSS Only (1spp)",   keyword = Controller.KW_CTSS,     aa = 1 },
            new ModeSpec { label = "CTSS + SER (1spp)",  keyword = Controller.KW_CTSS_SER, aa = 1 },
            new ModeSpec { label = "SSAA 2x2 (4spp)",    keyword = Controller.KW_ST,       aa = 2 },
            new ModeSpec { label = "SSAA 4x4 (16spp)",   keyword = Controller.KW_ST,       aa = 4 },
        };
    }

    private static int ChooseBatchSize(double probeMs)
    {
        if (probeMs < 4.0) return 20;
        if (probeMs < 15.0) return 10;
        if (probeMs < 50.0) return 5;
        if (probeMs < 150.0) return 2;
        return 1;
    }

    private static double RunBatch(Material mat, RenderTexture rt, Texture2D syncTex, int batchSize)
    {
        RenderTexture prev = RenderTexture.active;
        Vector4 prevScreen = Shader.GetGlobalVector("_ScreenParams");
        Shader.SetGlobalVector("_ScreenParams", new Vector4(rt.width, rt.height, 1f + 1f / rt.width, 1f + 1f / rt.height));
        var sw = Stopwatch.StartNew();
        for (int i = 0; i < batchSize; i++)
            Graphics.Blit(Texture2D.whiteTexture, rt, mat, 0);
        RenderTexture.active = rt;
        GL.Flush();
        syncTex.ReadPixels(new Rect(0, 0, 1, 1), 0, 0, false);
        sw.Stop();
        Shader.SetGlobalVector("_ScreenParams", prevScreen);
        RenderTexture.active = prev;
        return sw.Elapsed.TotalMilliseconds / batchSize;
    }

    private static void RunSuite(string[] shaderNames, int width, int height)
    {
        int prevVSync = QualitySettings.vSyncCount;
        int prevFps = Application.targetFrameRate;
        QualitySettings.vSyncCount = 0;
        Application.targetFrameRate = -1;

        string timestamp = DateTime.Now.ToString("yyyyMMdd_HHmmss", CultureInfo.InvariantCulture);
        string projectRoot = Path.GetFullPath(Path.Combine(Application.dataPath, ".."));
        string outDir = Path.Combine(projectRoot, "benchmarks", $"unity_clean_cli_{timestamp}");
        Directory.CreateDirectory(outDir);

        RenderTexture rt = new RenderTexture(width, height, 0, RenderTextureFormat.ARGB32, RenderTextureReadWrite.Default);
        rt.filterMode = FilterMode.Point;
        rt.Create();
        Texture2D readTex = new Texture2D(width, height, TextureFormat.RGBA32, false);
        Texture2D syncTex = new Texture2D(1, 1, TextureFormat.RGBA32, false);

        var csv = new StringBuilder();
        csv.AppendLine("scene,method,keyword,aa,width,height,batch_size,mean_ms,median_ms,min_ms,p95_ms,fps,rel_pct_vs_st,graphics_api");
        string gfxApi = SystemInfo.graphicsDeviceType.ToString();
        Debug.Log($"[CTSS CLI Bench] GPU={SystemInfo.graphicsDeviceName} | API={gfxApi} | Res={width}x{height}");

        try
        {
            for (int sIdx = 0; sIdx < shaderNames.Length; sIdx++)
            {
                string sName = shaderNames[sIdx];
                Shader shader = Shader.Find(sName);
                if (shader == null)
                {
                    Debug.LogError($"[CTSS CLI Bench] Shader not found: {sName}");
                    continue;
                }

                string shortName = sName.Replace("Unlit/", "");
                string sceneDir = Path.Combine(outDir, shortName);
                Directory.CreateDirectory(sceneDir);

                Material mat = new Material(shader);
                if (mat.HasProperty("_MousePos")) mat.SetVector("_MousePos", new Vector4(1f, 0f, 0f, 0f));
                if (mat.HasProperty("_CAMERA_STATIC")) mat.SetFloat("_CAMERA_STATIC", 1f);
                if (mat.HasProperty("_SHOW_TRANS_1")) mat.SetFloat("_SHOW_TRANS_1", 1f);
                if (mat.HasProperty("_SHOW_TRANS_2")) mat.SetFloat("_SHOW_TRANS_2", 1f);
                if (mat.HasProperty("_SHOW_TRANS_3")) mat.SetFloat("_SHOW_TRANS_3", 1f);

                bool isTrans = sName.Contains("transparency");
                ModeSpec[] modes = GetModes(isTrans);
                double baseMs = 1.0;

                for (int mIdx = 0; mIdx < modes.Length; mIdx++)
                {
                    ModeSpec m = modes[mIdx];
                    Controller.SetModeKeyword(mat, m.keyword);
                    if (mat.HasProperty("_AA_FACTOR")) mat.SetInt("_AA_FACTOR", m.aa);

                    // First blit compiles/links GPU program; second probe picks safe batch size
                    RunBatch(mat, rt, syncTex, 1);
                    double probe = RunBatch(mat, rt, syncTex, 1);
                    int batchSize = ChooseBatchSize(probe);

                    // Warmup
                    for (int w = 0; w < 2; w++) RunBatch(mat, rt, syncTex, batchSize);

                    // Timed batches
                    const int numBatches = 8;
                    double[] vals = new double[numBatches];
                    for (int b = 0; b < numBatches; b++)
                        vals[b] = RunBatch(mat, rt, syncTex, batchSize);

                    // Save clean PNG
                    RunBatch(mat, rt, syncTex, 1);
                    RenderTexture prev = RenderTexture.active;
                    RenderTexture.active = rt;
                    readTex.ReadPixels(new Rect(0, 0, width, height), 0, 0, false);
                    readTex.Apply(false, false);
                    RenderTexture.active = prev;
                    string safe = m.label.Replace(" ", "_").Replace("(", "").Replace(")", "").Replace("+", "plus");
                    File.WriteAllBytes(Path.Combine(sceneDir, $"{mIdx:D2}_{safe}.png"), readTex.EncodeToPNG());

                    Array.Sort(vals);
                    double sum = 0.0;
                    for (int i = 0; i < vals.Length; i++) sum += vals[i];
                    double mean = sum / vals.Length;
                    double med = 0.5 * (vals[vals.Length / 2 - 1] + vals[vals.Length / 2]);
                    double minV = vals[0];
                    double p95 = vals[Mathf.Clamp(Mathf.CeilToInt(0.95f * vals.Length) - 1, 0, vals.Length - 1)];
                    if (mIdx == 0) baseMs = Math.Max(1e-6, mean);
                    double fps = 1000.0 / Math.Max(1e-6, mean);
                    double rel = 100.0 * mean / baseMs;

                    Debug.Log($"[CTSS CLI Bench] {shortName,-22} | {m.label,-20} | Mean={mean,7:F3} ms | Med={med,7:F3} ms | {fps,6:F1} FPS | {rel,5:F1}% | x{batchSize}");
                    csv.AppendLine(string.Format(
                        CultureInfo.InvariantCulture,
                        "{0},\"{1}\",{2},{3},{4},{5},{6},{7:F4},{8:F4},{9:F4},{10:F4},{11:F2},{12:F1},{13}",
                        shortName, m.label, m.keyword, m.aa, width, height, batchSize,
                        mean, med, minV, p95, fps, rel, gfxApi));
                }

                UnityEngine.Object.DestroyImmediate(mat);
            }

            string csvPath = Path.Combine(outDir, "results.csv");
            File.WriteAllText(csvPath, csv.ToString(), Encoding.UTF8);
            Debug.Log($"[CTSS CLI Bench] Saved results to: {csvPath}");
        }
        finally
        {
            rt.Release();
            UnityEngine.Object.DestroyImmediate(rt);
            UnityEngine.Object.DestroyImmediate(readTex);
            UnityEngine.Object.DestroyImmediate(syncTex);
            QualitySettings.vSyncCount = prevVSync;
            Application.targetFrameRate = prevFps;
        }
    }
}
