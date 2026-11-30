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

        private static readonly string[] Table3SceneShaders =
        {
            "Unlit/transparency_row",
            "Unlit/transparency_9layers"
        };

        private Controller controller;
        private bool panelOpen = false;
        private bool isRunning = false;
        private bool abortRequested = false;

        private int resIdx = 0; // default 1280x720
        private bool runAllScenes = false;
        private bool table3Only = false;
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

        private static BenchMode[] ModesForTable3()
        {
            // Include sphere tracing in the raw file so its legacy rel_pct_vs_st column remains valid.
            // The dedicated Table 3 export contains only these rows and uses CTSS + SER as 100%.
            return new[]
            {
                new BenchMode { label = "SphereTrace (1spp)", keyword = Controller.KW_ST, aaFactor = 1 },
                new BenchMode { label = "CTSS + SER (1spp)", keyword = Controller.KW_CTSS_SER, aaFactor = 1 },
                new BenchMode { label = "CTSS + Transp (1spp)", keyword = Controller.KW_TRANSP, aaFactor = 1 }
            };
        }

        public void StartBenchmark()
        {
            StartBenchmark(false);
        }

        public void StartTable3Benchmark()
        {
            StartBenchmark(true);
        }

        private void StartBenchmark(bool forTable3)
        {
            if (isRunning || controller == null || controller.ActiveMaterial == null) return;
            table3Only = forTable3;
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
            bool isTable3Run = table3Only;

            var res = Resolutions[isTable3Run ? 0 : resIdx];
            string[] scenes = isTable3Run ? Table3SceneShaders : (runAllScenes ? AllSceneShaders : new[] { origShader });

            string timestamp = DateTime.Now.ToString("yyyyMMdd_HHmmss_fff", CultureInfo.InvariantCulture);
            string projectRoot = Path.GetFullPath(Path.Combine(Application.dataPath, ".."));
            string outputName = $"{(isTable3Run ? "unity_table3" : "unity_clean")}_{timestamp}";
            string outDir = Path.Combine(projectRoot, "benchmarks", outputName);
            int suffix = 1;
            while (Directory.Exists(outDir))
                outDir = Path.Combine(projectRoot, "benchmarks", outputName + "_" + suffix++);
            Directory.CreateDirectory(outDir);
            lastOutputDir = outDir;

            RenderTexture rt = new RenderTexture(res.w, res.h, 0, RenderTextureFormat.ARGB32, RenderTextureReadWrite.Default);
            rt.filterMode = FilterMode.Point;
            rt.Create();

            Texture2D readTex = new Texture2D(res.w, res.h, TextureFormat.RGBA32, false);
            Texture2D syncTex = new Texture2D(1, 1, TextureFormat.RGBA32, false);

            var allRows = new List<BenchRow>();
            var table3Materials = new List<Material>();
            int totalUnits = 0;
            for (int i = 0; i < scenes.Length; i++)
                totalUnits += (isTable3Run ? ModesForTable3() : ModesForScene(scenes[i].Contains("transparency"))).Length;
            int doneUnits = 0;

            string gfxApi = SystemInfo.graphicsDeviceType.ToString();
            FrameTiming[] timings = new FrameTiming[1];
            bool table3OutputWritten = false;

            QualitySettings.vSyncCount = 0;
            Application.targetFrameRate = -1;
            try
            {
                for (int sIdx = 0; sIdx < scenes.Length && !abortRequested; sIdx++)
                {
                    Material mat;
                    string sceneShort;
                    bool isTrans;
                    if (isTable3Run)
                    {
                        Shader sceneShader = Shader.Find(scenes[sIdx]);
                        if (sceneShader == null || !sceneShader.isSupported)
                            throw new InvalidOperationException("Table 3 shader missing or unsupported: " + scenes[sIdx]);
                        mat = new Material(sceneShader);
                        table3Materials.Add(mat);
                        sceneShort = scenes[sIdx].Replace("Unlit/", "");
                        isTrans = true;
                    }
                    else
                    {
                        controller.SwitchSceneByShader(scenes[sIdx]);
                        mat = controller.ActiveMaterial;
                        sceneShort = controller.ActiveSceneShortName;
                        isTrans = controller.IsTransparentScene;
                    }
                    BenchMode[] modes = isTable3Run ? ModesForTable3() : ModesForScene(isTrans);

                    if (isTable3Run)
                    {
                        if (mat.HasProperty("_CAMERA_STATIC")) mat.SetFloat("_CAMERA_STATIC", 1f);
                        if (mat.HasProperty("_MousePos")) mat.SetVector("_MousePos", new Vector4(1f, 0f, 0f, 0f));
                        if (mat.HasProperty("_SHOW_TRANS_1")) mat.SetFloat("_SHOW_TRANS_1", 1f);
                        if (mat.HasProperty("_SHOW_TRANS_2")) mat.SetFloat("_SHOW_TRANS_2", 1f);
                        if (mat.HasProperty("_SHOW_TRANS_3")) mat.SetFloat("_SHOW_TRANS_3", 1f);
                        if (mat.HasProperty("_TRANSPARENCY_K_MAX")) mat.SetInt("_TRANSPARENCY_K_MAX", 8);
                    }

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

                        // First blit compiles the variant; second probe sizes batches using synchronized image time.
                        RunBlitBatchTimed(mat, rt, syncTex, 1);
                        double probeMs = RunBlitBatchTimed(mat, rt, syncTex, 1);
                        int batchSize = ChooseBatchSize(probeMs);

                        int thisWarmupBatches = isTable3Run ? 2 : warmupBatches;
                        int thisTimedBatches = isTable3Run ? 30 : timedBatches;
                        for (int w = 0; w < thisWarmupBatches; w++)
                            RunBlitBatchTimed(mat, rt, syncTex, batchSize);

                        double[] samples = new double[thisTimedBatches];
                        double gpuSum = 0.0;
                        int gpuCount = 0;

                        for (int b = 0; b < thisTimedBatches; b++)
                        {
                            samples[b] = RunBlitBatchTimed(mat, rt, syncTex, batchSize);

                            // FrameTimingManager reports presented frames, not this offscreen Blit.
                            // Keep the Table 3 field unavailable rather than attributing an unrelated frame.
                            if (!isTable3Run)
                            {
                                FrameTimingManager.CaptureFrameTimings();
                                if (FrameTimingManager.GetLatestTimings(1, timings) > 0 && timings[0].gpuFrameTime > 0.0)
                                {
                                    gpuSum += timings[0].gpuFrameTime;
                                    gpuCount++;
                                }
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
                    if (!isTable3Run && captured.Count == modes.Length && captured.Count > 0)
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
                        if (isTable3Run || sIdx == scenes.Length - 1 || !runAllScenes)
                            lastResults.Add(sceneRows[i]);
                        Debug.Log($"[CTSS Clean Bench] {sceneRows[i].scene} | {sceneRows[i].method} | " +
                                  $"Mean={sceneRows[i].meanMs:F3} ms ({sceneRows[i].fps:F1} FPS, {sceneRows[i].relPct:F0}% of ST, batch={sceneRows[i].batchSize})");
                    }
                }

                if (isTable3Run && abortRequested)
                {
                    statusMessage = "Table 3 benchmark aborted; incomplete outputs were discarded.";
                }
                else
                {
                    WriteCsv(Path.Combine(outDir, "results.csv"), allRows);
                    if (isTable3Run)
                    {
                        WriteTable3Outputs(outDir, allRows);
                        table3OutputWritten = true;
                        statusMessage = $"Table 3 benchmark complete. Outputs saved to benchmarks/{Path.GetFileName(outDir)}";
                    }
                    else
                        statusMessage = $"Done! Saved to benchmarks/{Path.GetFileName(outDir)}";
                }
            }
            finally
            {
                if (rt != null) { rt.Release(); Destroy(rt); }
                if (readTex != null) Destroy(readTex);
                if (syncTex != null) Destroy(syncTex);
                for (int i = 0; i < table3Materials.Count; i++)
                    if (table3Materials[i] != null) Destroy(table3Materials[i]);

                QualitySettings.vSyncCount = prevVSync;
                Application.targetFrameRate = prevTargetFps;
                if (!isTable3Run) controller.SwitchSceneByShader(origShader);
                if (isTable3Run && !table3OutputWritten && Directory.Exists(outDir))
                {
                    try { Directory.Delete(outDir, true); }
                    catch (Exception cleanupError) { Debug.LogWarning("Could not remove incomplete Table 3 output: " + cleanupError.Message); }
                }
                isRunning = false;
                abortRequested = false;
                table3Only = false;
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
            Stopwatch sw = Stopwatch.StartNew();
            try
            {
                Shader.SetGlobalVector("_ScreenParams", new Vector4(rt.width, rt.height, 1f + 1f / rt.width, 1f + 1f / rt.height));
                for (int i = 0; i < batchSize; i++)
                    Graphics.Blit(Texture2D.whiteTexture, rt, mat, 0);
                RenderTexture.active = rt;
                GL.Flush();
                syncTex.ReadPixels(new Rect(0, 0, 1, 1), 0, 0, false);
                sw.Stop();
            }
            finally
            {
                Shader.SetGlobalVector("_ScreenParams", prevScreen);
                RenderTexture.active = prev;
            }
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

        private static void WriteTable3Outputs(string outDir, List<BenchRow> rows)
        {
            var selected = new List<BenchRow>(4);
            string[] sceneNames = { "transparency_row", "transparency_9layers" };
            string[] methods = { "CTSS + SER (1spp)", "CTSS + Transp (1spp)" };
            for (int s = 0; s < sceneNames.Length; s++)
            for (int m = 0; m < methods.Length; m++)
            {
                BenchRow found = default(BenchRow);
                bool hasRow = false;
                for (int i = 0; i < rows.Count; i++)
                {
                    if (rows[i].scene == sceneNames[s] && rows[i].method == methods[m])
                    {
                        found = rows[i];
                        hasRow = true;
                        break;
                    }
                }
                if (!hasRow)
                    throw new InvalidDataException("Missing Table 3 benchmark row: " + sceneNames[s] + " / " + methods[m]);
                selected.Add(found);
            }

            var csv = new StringBuilder();
            csv.AppendLine("scene,variant,width,height,mean_ms,median_ms,p95_ms,fps,gpu_mgr_ms,rel_pct_vs_ctss_ser,graphics_api,batch_size,timed_batches");
            var tex = new StringBuilder();
            for (int s = 0; s < sceneNames.Length; s++)
            {
                BenchRow reference = selected[s * 2];
                if (reference.meanMs <= 0.0)
                    throw new InvalidDataException("Invalid CTSS + SER reference time for " + sceneNames[s]);
                for (int m = 0; m < methods.Length; m++)
                {
                    BenchRow r = selected[s * 2 + m];
                    double relative = 100.0 * r.meanMs / reference.meanMs;
                    string variant = m == 0 ? "CTSS + SER" : "CTSS + SER + Transp.";
                    csv.AppendLine(string.Format(CultureInfo.InvariantCulture,
                        "{0},\"{1}\",{2},{3},{4:F4},{5:F4},{6:F4},{7:F2},{8},{9:F1},{10},{11},30",
                        r.scene, variant, r.width, r.height, r.meanMs, r.medianMs, r.p95Ms, r.fps,
                        r.gpuMgrMs >= 0.0 ? r.gpuMgrMs.ToString("F4", CultureInfo.InvariantCulture) : "",
                        relative, r.graphicsApi, r.batchSize));

                    string latexScene = s == 0 ? @"\texttt{transparency\_row}" : @"\texttt{transparency\_9layers}";
                    string gpu = r.gpuMgrMs >= 0.0 ? LatexNumber(r.gpuMgrMs, 2) : "--";
                    tex.AppendLine(string.Format(CultureInfo.InvariantCulture,
                        "{0} & {1} & {2} & {3} & {4} & {5} & {6} & {7} \\\\",
                        latexScene, variant, LatexNumber(r.meanMs, 2), LatexNumber(r.medianMs, 2),
                        LatexNumber(r.p95Ms, 2), LatexNumber(r.fps, 2), gpu, LatexNumber(relative, 1)));
                }
            }
            File.WriteAllText(Path.Combine(outDir, "table3_summary.csv"), csv.ToString(), Encoding.UTF8);
            File.WriteAllText(Path.Combine(outDir, "table3_rows.tex"), tex.ToString(), Encoding.UTF8);
            string environment = "Unity version: " + Application.unityVersion + "\n" +
                "Operating system: " + SystemInfo.operatingSystem + "\n" +
                "CPU: " + SystemInfo.processorType + " (" + SystemInfo.processorCount + " logical cores)\n" +
                "GPU: " + SystemInfo.graphicsDeviceName + "\n" +
                "Graphics memory (MB): " + SystemInfo.graphicsMemorySize + "\n" +
                "Graphics API: " + SystemInfo.graphicsDeviceType + "\n" +
                "Resolution: 1280x720\nScenes: transparency_row, transparency_9layers\n" +
                "Modes: CTSS + SER; CTSS + SER + transparency\nWarmup batches: 2\nTimed batches per mode and scene: 30\n" +
                "Batch size: selected adaptively; each sample is normalized per image\n" +
                "Camera: static; _MousePos=(1,0,0,0); transparent layers enabled\n" +
                "K_max: 8 for the nine-layer scene; scene material defaults otherwise retained\n" +
                "Timing: Stopwatch around offscreen Graphics.Blit, GL.Flush and 1x1 Texture2D.ReadPixels; includes synchronization and readback, not pure GPU time or real application FPS\n" +
                "FrameTimingManager: omitted for this offscreen benchmark because it reports presented frames and cannot be attributed to the manual Blit; table field is --\n" +
                "Relative percentage: per-scene mean time divided by CTSS + SER mean time, multiplied by 100\n";
            File.WriteAllText(Path.Combine(outDir, "environment.txt"), environment, Encoding.UTF8);
        }

        private static string LatexNumber(double value, int decimals)
        {
            return value.ToString("F" + decimals, CultureInfo.InvariantCulture).Replace(".", "{,}");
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
                if (GUILayout.Button("<b>Run Table 3 Benchmark (Row + 9 Layers, 720p)</b>")) StartTable3Benchmark();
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
