using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Text;
using UnityEngine;
using Debug = UnityEngine.Debug;

namespace shaders
{
    /// <summary>
    /// VSync-free, compile-time-isolated GPU benchmark suite for CTSS + SER + K-Bitmasks Transparency.
    /// Uses fixed-resolution offscreen RenderTexture with adaptive batched GPU-sync timing (amortizing
    /// OpenGL ReadPixels stall overhead while avoiding GPU TDR) and records FrameTimingManager GPU ms when available.
    /// </summary>
    public class CTSSBenchmark : MonoBehaviour
    {
        private struct BenchMode
        {
            public string label;
            public string keyword;
            public int aaFactor;
        }

        private struct BenchRow
        {
            public string scene;
            public string method;
            public string keyword;
            public int aa;
            public int width;
            public int height;
            public int batchSize;
            public double meanMs;
            public double medianMs;
            public double minMs;
            public double p95Ms;
            public double gpuMgrMs;
            public double fps;
            public double relPct;
            public double psnrVsSsaa4;
            public double rmseVsSsaa4;
            public string graphicsApi;
        }

        private static readonly string[] AllSceneShaders =
        {
            "Unlit/primitives",
            "Unlit/transparency",
            "Unlit/sponza",
            "Unlit/grid_box",
            "Unlit/transparency_layers",
            "Unlit/transparency_row",
            "Unlit/transparency_9layers"
        };

        private static readonly (int w, int h, string label)[] Resolutions =
        {
            (1280, 720, "1280x720 (720p)"),
            (1920, 1080, "1920x1080 (1080p)"),
            (2560, 1440, "2560x1440 (1440p)")
        };

        private Controller controller;
        private bool panelOpen = false;
        private bool isRunning = false;
        private bool abortRequested = false;

        private int resIdx = 0; // default 1280x720
        private bool runAllScenes = false;
        private bool saveScreenshots = true;
        private int warmupBatches = 2;
        private int timedBatches = 8;

        private string statusMessage = "Idle";
        private string lastOutputDir = "";
        private float progress01 = 0f;
        private readonly List<BenchRow> lastResults = new List<BenchRow>();
        private Vector2 scrollPos = Vector2.zero;

        public bool PanelOpen => panelOpen;
        public bool IsRunning => isRunning;
        public bool HideHUD => false;

        public void Bind(Controller owner) => controller = owner;
        public void TogglePanel() => panelOpen = !panelOpen;

        void Update()
        {
            if (isRunning && Input.GetKeyDown(KeyCode.Escape))
            {
                abortRequested = true;
                statusMessage = "Abort requested [Esc]...";
            }
        }

        private static BenchMode[] ModesForScene(bool isTransparent)
        {
            if (isTransparent)
            {
                return new[]
                {
                    new BenchMode { label = "SphereTrace (1spp)",   keyword = Controller.KW_ST,       aaFactor = 1 },
                    new BenchMode { label = "CTSS Only (1spp)",     keyword = Controller.KW_CTSS,     aaFactor = 1 },
                    new BenchMode { label = "CTSS + SER (1spp)",    keyword = Controller.KW_CTSS_SER, aaFactor = 1 },
                    new BenchMode { label = "CTSS + Transp (1spp)", keyword = Controller.KW_TRANSP,   aaFactor = 1 },
                    new BenchMode { label = "SSAA 2x2 (4spp)",      keyword = Controller.KW_ST,       aaFactor = 2 },
                    new BenchMode { label = "SSAA 4x4 (16spp)",     keyword = Controller.KW_ST,       aaFactor = 4 },
                };
            }
            return new[]
            {
                new BenchMode { label = "SphereTrace (1spp)", keyword = Controller.KW_ST,       aaFactor = 1 },
                new BenchMode { label = "CTSS Only (1spp)",   keyword = Controller.KW_CTSS,     aaFactor = 1 },
                new BenchMode { label = "CTSS + SER (1spp)",  keyword = Controller.KW_CTSS_SER, aaFactor = 1 },
                new BenchMode { label = "SSAA 2x2 (4spp)",    keyword = Controller.KW_ST,       aaFactor = 2 },
                new BenchMode { label = "SSAA 4x4 (16spp)",   keyword = Controller.KW_ST,       aaFactor = 4 },
            };
        }

        public void StartBenchmark()
        {
            if (isRunning || controller == null || controller.ActiveMaterial == null) return;
            abortRequested = false;
            isRunning = true;
            panelOpen = true;
            progress01 = 0f;
            lastResults.Clear();
            StartCoroutine(RunBenchmarkCoroutine());
        }

        private IEnumerator RunBenchmarkCoroutine()
        {
            int prevVSync = QualitySettings.vSyncCount;
            int prevTargetFps = Application.targetFrameRate;
            string origShader = controller.ActiveMaterial.shader != null ? controller.ActiveMaterial.shader.name : "Unlit/primitives";

            QualitySettings.vSyncCount = 0;
            Application.targetFrameRate = -1;

            var res = Resolutions[resIdx];
            string[] scenes = runAllScenes ? AllSceneShaders : new[] { origShader };

            string timestamp = DateTime.Now.ToString("yyyyMMdd_HHmmss", CultureInfo.InvariantCulture);
            string projectRoot = Path.GetFullPath(Path.Combine(Application.dataPath, ".."));
            string outDir = Path.Combine(projectRoot, "benchmarks", $"unity_clean_{timestamp}");
            Directory.CreateDirectory(outDir);
            lastOutputDir = outDir;

            RenderTexture rt = new RenderTexture(res.w, res.h, 0, RenderTextureFormat.ARGB32, RenderTextureReadWrite.Default);
            rt.filterMode = FilterMode.Point;
            rt.Create();

            Texture2D readTex = new Texture2D(res.w, res.h, TextureFormat.RGBA32, false);
            Texture2D syncTex = new Texture2D(1, 1, TextureFormat.RGBA32, false);

            var allRows = new List<BenchRow>();
            int totalUnits = 0;
            for (int i = 0; i < scenes.Length; i++)
                totalUnits += ModesForScene(scenes[i].Contains("transparency")).Length;
            int doneUnits = 0;

            string gfxApi = SystemInfo.graphicsDeviceType.ToString();
            FrameTiming[] timings = new FrameTiming[1];

            try
            {
                for (int sIdx = 0; sIdx < scenes.Length && !abortRequested; sIdx++)
                {
                    controller.SwitchSceneByShader(scenes[sIdx]);
                    Material mat = controller.ActiveMaterial;
                    string sceneShort = controller.ActiveSceneShortName;
                    bool isTrans = controller.IsTransparentScene;
                    BenchMode[] modes = ModesForScene(isTrans);

                    string sceneDir = Path.Combine(outDir, sceneShort);
                    if (saveScreenshots) Directory.CreateDirectory(sceneDir);

                    var sceneRows = new List<BenchRow>(modes.Length);
                    var captured = new List<Color32[]>(modes.Length);
                    double baselineMs = 1.0;

                    for (int mIdx = 0; mIdx < modes.Length && !abortRequested; mIdx++)
                    {
                        BenchMode m = modes[mIdx];
                        statusMessage = $"[{sceneShort}] ({mIdx + 1}/{modes.Length}) {m.label}";
                        yield return null;
                        if (abortRequested) break;

                        Controller.SetModeKeyword(mat, m.keyword);
                        if (mat.HasProperty("_AA_FACTOR")) mat.SetInt("_AA_FACTOR", m.aaFactor);

                        // First blit compiles/links shader variant; second probe measures pure GPU cost for safe batch sizing
                        RunBlitBatchTimed(mat, rt, syncTex, 1);
                        double probeMs = RunBlitBatchTimed(mat, rt, syncTex, 1);
                        int batchSize = ChooseBatchSize(probeMs);

                        for (int w = 0; w < warmupBatches; w++)
                            RunBlitBatchTimed(mat, rt, syncTex, batchSize);

                        double[] samples = new double[timedBatches];
                        double gpuSum = 0.0;
                        int gpuCount = 0;

                        for (int b = 0; b < timedBatches; b++)
                        {
                            samples[b] = RunBlitBatchTimed(mat, rt, syncTex, batchSize);

                            FrameTimingManager.CaptureFrameTimings();
                            if (FrameTimingManager.GetLatestTimings(1, timings) > 0 && timings[0].gpuFrameTime > 0.0)
                            {
                                gpuSum += timings[0].gpuFrameTime;
                                gpuCount++;
                            }
                        }

                        // Capture PNG & pixels for PSNR/RMSE vs SSAA 4x4
                        RunBlitBatchTimed(mat, rt, syncTex, 1);
                        string pngPath = saveScreenshots
                            ? Path.Combine(sceneDir, $"{mIdx:D2}_{Sanitize(m.label)}.png")
                            : null;
                        Color32[] px = CapturePixels(rt, readTex, pngPath);
                        captured.Add(px);

                        var st = Summarize(samples);
                        if (mIdx == 0) baselineMs = Math.Max(1e-6, st.mean);

                        var row = new BenchRow
                        {
                            scene = sceneShort,
                            method = m.label,
                            keyword = m.keyword,
                            aa = m.aaFactor,
                            width = res.w,
                            height = res.h,
                            batchSize = batchSize,
                            meanMs = st.mean,
                            medianMs = st.median,
                            minMs = st.min,
                            p95Ms = st.p95,
                            gpuMgrMs = gpuCount > 0 ? (gpuSum / gpuCount) : -1.0,
                            fps = st.mean > 0.0 ? (1000.0 / st.mean) : 0.0,
                            relPct = 100.0 * st.mean / baselineMs,
                            psnrVsSsaa4 = -1.0,
                            rmseVsSsaa4 = -1.0,
                            graphicsApi = gfxApi
                        };

                        sceneRows.Add(row);
                        doneUnits++;
                        progress01 = (float)doneUnits / Mathf.Max(1, totalUnits);
                    }

                    // Compute PSNR/RMSE against SSAA 4x4 (last entry) for opaque variants
                    if (captured.Count == modes.Length && captured.Count > 0)
                    {
                        Color32[] refPx = captured[captured.Count - 1];
                        for (int i = 0; i < sceneRows.Count; i++)
                        {
                            if (sceneRows[i].keyword == Controller.KW_TRANSP) continue;
                            var row = sceneRows[i];
                            ComputeError(refPx, captured[i], out row.rmseVsSsaa4, out row.psnrVsSsaa4);
                            sceneRows[i] = row;
                        }
                    }

                    for (int i = 0; i < sceneRows.Count; i++)
                    {
                        allRows.Add(sceneRows[i]);
                        if (sIdx == scenes.Length - 1 || !runAllScenes)
                            lastResults.Add(sceneRows[i]);
                        Debug.Log($"[CTSS Clean Bench] {sceneRows[i].scene} | {sceneRows[i].method} | " +
                                  $"Mean={sceneRows[i].meanMs:F3} ms ({sceneRows[i].fps:F1} FPS, {sceneRows[i].relPct:F0}% of ST, batch={sceneRows[i].batchSize})");
                    }
                }

                WriteCsv(Path.Combine(outDir, "results.csv"), allRows);
                statusMessage = abortRequested
                    ? $"Aborted. Saved partial CSV in benchmarks/{Path.GetFileName(outDir)}"
                    : $"Done! Saved to benchmarks/{Path.GetFileName(outDir)}";
            }
            finally
            {
                if (rt != null) { rt.Release(); Destroy(rt); }
                if (readTex != null) Destroy(readTex);
                if (syncTex != null) Destroy(syncTex);

                QualitySettings.vSyncCount = prevVSync;
                Application.targetFrameRate = prevTargetFps;
                controller.SwitchSceneByShader(origShader);
                isRunning = false;
                abortRequested = false;
            }
        }

        private static int ChooseBatchSize(double singleBlitMs)
        {
            if (singleBlitMs < 4.0) return 20;
            if (singleBlitMs < 15.0) return 10;
            if (singleBlitMs < 50.0) return 5;
            if (singleBlitMs < 150.0) return 2;
            return 1;
        }

        private static double RunBlitBatchTimed(Material mat, RenderTexture rt, Texture2D syncTex, int batchSize)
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

        private static Color32[] CapturePixels(RenderTexture rt, Texture2D readTex, string pngPath)
        {
            RenderTexture prev = RenderTexture.active;
            RenderTexture.active = rt;
            readTex.ReadPixels(new Rect(0, 0, rt.width, rt.height), 0, 0, false);
            readTex.Apply(false, false);
            RenderTexture.active = prev;
            if (!string.IsNullOrEmpty(pngPath))
                File.WriteAllBytes(pngPath, readTex.EncodeToPNG());
            return readTex.GetPixels32();
        }

        private static void ComputeError(Color32[] refPx, Color32[] curPx, out double rmse, out double psnr)
        {
            double sq = 0.0;
            int n = refPx.Length;
            for (int i = 0; i < n; i++)
            {
                double dr = curPx[i].r - refPx[i].r;
                double dg = curPx[i].g - refPx[i].g;
                double db = curPx[i].b - refPx[i].b;
                sq += dr * dr + dg * dg + db * db;
            }
            double mse = sq / (3.0 * n);
            rmse = Math.Sqrt(mse);
            psnr = mse > 1e-12 ? (10.0 * Math.Log10((255.0 * 255.0) / mse)) : 999.0;
        }

        private static (double mean, double median, double min, double p95) Summarize(double[] s)
        {
            Array.Sort(s);
            double sum = 0.0;
            for (int i = 0; i < s.Length; i++) sum += s[i];
            double mean = sum / s.Length;
            double med = (s.Length % 2 == 1) ? s[s.Length / 2] : 0.5 * (s[s.Length / 2 - 1] + s[s.Length / 2]);
            int p95Idx = Mathf.Clamp(Mathf.CeilToInt(0.95f * s.Length) - 1, 0, s.Length - 1);
            return (mean, med, s[0], s[p95Idx]);
        }

        private static string Sanitize(string s)
        {
            var sb = new StringBuilder(s.Length);
            for (int i = 0; i < s.Length; i++)
                sb.Append(char.IsLetterOrDigit(s[i]) ? s[i] : '_');
            return sb.ToString();
        }

        private static void WriteCsv(string path, List<BenchRow> rows)
        {
            var sb = new StringBuilder();
            sb.AppendLine("scene,method,keyword,aa,width,height,batch_size,mean_ms,median_ms,min_ms,p95_ms,gpu_mgr_ms,fps,rel_pct_vs_st,psnr_vs_ssaa4,rmse_vs_ssaa4,graphics_api");
            for (int i = 0; i < rows.Count; i++)
            {
                var r = rows[i];
                sb.AppendLine(string.Format(
                    CultureInfo.InvariantCulture,
                    "{0},\"{1}\",{2},{3},{4},{5},{6},{7:F4},{8:F4},{9:F4},{10:F4},{11:F4},{12:F2},{13:F1},{14:F2},{15:F4},{16}",
                    r.scene, r.method, r.keyword, r.aa, r.width, r.height, r.batchSize,
                    r.meanMs, r.medianMs, r.minMs, r.p95Ms, r.gpuMgrMs, r.fps,
                    r.relPct, r.psnrVsSsaa4, r.rmseVsSsaa4, r.graphicsApi));
            }
            File.WriteAllText(path, sb.ToString(), Encoding.UTF8);
        }

        void OnGUI()
        {
            if (!panelOpen && !isRunning) return;

            float h = Mathf.Min(380f, Screen.height - 295f);
            Rect rect = (h >= 210f)
                ? new Rect(12, 285, 430, h)
                : new Rect(354, 12, 430, Mathf.Min(380f, Screen.height - 24f));

            GUILayout.BeginArea(rect, GUI.skin.box);
            GUILayout.BeginHorizontal();
            GUILayout.Label("<b>CTSS GPU Benchmark Suite [B]</b>");
            if (!isRunning && GUILayout.Button("Close", GUILayout.Width(52))) panelOpen = false;
            GUILayout.EndHorizontal();

            GUI.enabled = !isRunning;
            GUILayout.BeginHorizontal();
            for (int i = 0; i < Resolutions.Length; i++)
            {
                if (GUILayout.Toggle(resIdx == i, Resolutions[i].label, "Button")) resIdx = i;
            }
            GUILayout.EndHorizontal();

            GUILayout.BeginHorizontal();
            runAllScenes = GUILayout.Toggle(runAllScenes, "All 7 Scenes");
            saveScreenshots = GUILayout.Toggle(saveScreenshots, "Save PNGs");
            GUILayout.Label($"Batches:{timedBatches}", GUILayout.Width(72));
            if (GUILayout.Button("-", GUILayout.Width(22))) timedBatches = Mathf.Max(2, timedBatches - 2);
            if (GUILayout.Button("+", GUILayout.Width(22))) timedBatches = Mathf.Min(30, timedBatches + 2);
            GUILayout.EndHorizontal();
            GUI.enabled = true;

            if (!isRunning)
            {
                if (GUILayout.Button("<b>Run Isolated GPU Benchmark (VSync OFF)</b>")) StartBenchmark();
            }
            else
            {
                if (GUILayout.Button("<b>Abort [Esc]</b>")) abortRequested = true;
                Rect pb = GUILayoutUtility.GetRect(100, 14);
                GUI.Box(pb, "");
                GUI.Box(new Rect(pb.x, pb.y, pb.width * Mathf.Clamp01(progress01), pb.height), $"{progress01 * 100f:F0}%");
            }

            GUILayout.Label($"<i>{statusMessage}</i>");
            if (!string.IsNullOrEmpty(lastOutputDir))
                GUILayout.Label($"<size=10>{lastOutputDir}</size>");

            if (lastResults.Count > 0)
            {
                GUILayout.Label("<b>Method               | Mean ms |   FPS |  %ST | Batch</b>");
                scrollPos = GUILayout.BeginScrollView(scrollPos, GUILayout.ExpandHeight(true));
                for (int i = 0; i < lastResults.Count; i++)
                {
                    var r = lastResults[i];
                    GUILayout.Label(string.Format(
                        CultureInfo.InvariantCulture,
                        "{0,-20} | {1,7:F2} | {2,5:F1} | {3,3:F0}% | x{4}",
                        r.method, r.meanMs, r.fps, r.relPct, r.batchSize));
                }
                GUILayout.EndScrollView();
            }

            GUILayout.EndArea();
        }
    }
}
