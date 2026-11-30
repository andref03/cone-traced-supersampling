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

/// <summary>Repeatable K-max sensitivity benchmark for the nine-layer transparency shader.</summary>
public static class CTSSKMaxSensitivityBenchmark
{
    private const int Width = 1280;
    private const int Height = 720;
    private const int Repetitions = 5;
    private const int TimedBatches = 30;
    private const int BatchSize = 1;
    private const int GridSize = 8;
    private const int MaxSupportedK = 16;
    private const string MainShaderName = "Unlit/transparency_9layers";
    private const string InspectShaderName = "Hidden/CTSSInspect/transparency_9layers";
    private static readonly int[] KMaxValues = { 4, 8, 16 };

    [MenuItem("CTSS/Run K-max Sensitivity Benchmark (9 Layers, 720p)")]
    public static void RunFromMenu() { Run(); }

    // Can also be invoked with Unity -batchmode -executeMethod CTSSKMaxSensitivityBenchmark.Run.
    public static void Run()
    {
        if (SystemInfo.graphicsDeviceType == UnityEngine.Rendering.GraphicsDeviceType.Null ||
            string.IsNullOrEmpty(SystemInfo.graphicsDeviceName) || SystemInfo.graphicsShaderLevel < 50)
            throw new InvalidOperationException("K-max benchmark requires an active graphics device supporting shader model 5.0.");

        Shader mainShader = Shader.Find(MainShaderName);
        Shader inspectShader = Shader.Find(InspectShaderName);
        if (mainShader == null || !mainShader.isSupported)
            throw new InvalidOperationException("Main nine-layer shader is missing or unsupported: " + MainShaderName);
        if (inspectShader == null || !inspectShader.isSupported)
            throw new InvalidOperationException("Nine-layer pixel inspector shader is missing or unsupported: " + InspectShaderName);

        string root = Path.GetFullPath(Path.Combine(Application.dataPath, ".."));
        string benchmarkRoot = Path.Combine(root, "benchmarks");
        Directory.CreateDirectory(benchmarkRoot);
        string stamp = DateTime.Now.ToString("yyyyMMdd_HHmmss_fff", CultureInfo.InvariantCulture);
        string finalDir = Path.Combine(benchmarkRoot, "kmax_sensitivity_9layers_" + stamp);
        string stagingDir = finalDir + ".partial";
        if (Directory.Exists(finalDir) || Directory.Exists(stagingDir))
            throw new IOException("Benchmark output already exists; refusing to overwrite: " + finalDir);
        Directory.CreateDirectory(stagingDir);

        int prevVSync = QualitySettings.vSyncCount;
        int prevFps = Application.targetFrameRate;
        RenderTexture prevActive = RenderTexture.active;
        Vector4 prevScreen = Shader.GetGlobalVector("_ScreenParams");
        RenderTexture target = null;
        RenderTexture diagnosticTarget = null;
        Texture2D syncReadback = null;
        Texture2D captureReadback = null;
        Texture2D inspectReadback = null;
        Material mainMat = null;
        Material inspectMat = null;
        bool committed = false;
        try
        {
            QualitySettings.vSyncCount = 0;
            Application.targetFrameRate = -1;
            Shader.SetGlobalVector("_ScreenParams", new Vector4(Width, Height, 1f + 1f / Width, 1f + 1f / Height));

            target = new RenderTexture(Width, Height, 0, RenderTextureFormat.ARGB32, RenderTextureReadWrite.Default);
            target.filterMode = FilterMode.Point;
            if (!target.Create() || !target.IsCreated())
                throw new InvalidOperationException("Could not create 1280x720 benchmark RenderTexture.");
            diagnosticTarget = new RenderTexture(32, 20, 0, RenderTextureFormat.ARGBFloat, RenderTextureReadWrite.Linear);
            diagnosticTarget.filterMode = FilterMode.Point;
            if (!diagnosticTarget.Create() || !diagnosticTarget.IsCreated())
                throw new InvalidOperationException("Could not create floating-point inspector RenderTexture.");
            syncReadback = new Texture2D(1, 1, TextureFormat.RGBA32, false);
            captureReadback = new Texture2D(Width, Height, TextureFormat.RGBA32, false);
            inspectReadback = new Texture2D(32, 20, TextureFormat.RGBAFloat, false);
            mainMat = new Material(mainShader);
            inspectMat = new Material(inspectShader);
            ConfigureMaterial(mainMat);
            ConfigureMaterial(inspectMat);
            Controller.SetModeKeyword(mainMat, "_CTSS_MODE_TRANSP");
            Controller.SetModeKeyword(inspectMat, "_CTSS_MODE_TRANSP");

            var timingRows = new StringBuilder();
            timingRows.AppendLine("k_max,repetition,width,height,batch_size,timed_batches,mean_ms,median_ms,p95_ms,fps_from_mean,graphics_api");
            var sampleRows = new StringBuilder();
            sampleRows.AppendLine("k_max,x,y,k_active,num_samples,num_steps,total_occupied,total_slot_capacity,background_weight");
            var captures = new Dictionary<int, Color32[]>();
            var observedActiveK = new Dictionary<int, List<int>>();
            var traceStatsByPixel = new Dictionary<int, Vector2Int>();
            string api = SystemInfo.graphicsDeviceType.ToString();

            for (int rep = 0; rep < Repetitions; rep++)
            {
                // Cyclic order distributes each K-max across early, middle and late positions.
                for (int position = 0; position < KMaxValues.Length; position++)
                {
                    int kmax = KMaxValues[(position + rep) % KMaxValues.Length];
                    if (kmax < 2 || kmax > MaxSupportedK)
                        throw new InvalidOperationException("K_max is outside the shader-supported range 2.." + MaxSupportedK + ".");
                    mainMat.SetInt("_TRANSPARENCY_K", 8); // base/reference K remains fixed
                    mainMat.SetInt("_TRANSPARENCY_K_MAX", kmax);
                    inspectMat.SetInt("_TRANSPARENCY_K", 8);
                    inspectMat.SetInt("_TRANSPARENCY_K_MAX", kmax);

                    // Compile variant and warm the GPU before timed batches.
                    RenderBatch(mainMat, target, syncReadback, BatchSize);
                    for (int warm = 0; warm < 3; warm++)
                        RenderBatch(mainMat, target, syncReadback, BatchSize);

                    double[] times = new double[TimedBatches];
                    for (int b = 0; b < TimedBatches; b++)
                        times[b] = RenderBatch(mainMat, target, syncReadback, BatchSize);
                    Array.Sort(times);
                    double mean = 0;
                    for (int i = 0; i < times.Length; i++) mean += times[i];
                    mean /= times.Length;
                    double median = 0.5 * (times[14] + times[15]);
                    double p95 = times[(int)Math.Ceiling(0.95 * times.Length) - 1];
                    timingRows.AppendLine(string.Format(CultureInfo.InvariantCulture,
                        "{0},{1},{2},{3},{4},{5},{6:F5},{7:F5},{8:F5},{9:F3},{10}",
                        kmax, rep + 1, Width, Height, BatchSize, TimedBatches, mean, median, p95, 1000.0 / mean, api));

                    // Capture through the same shader/material/RenderTexture path used for timing.
                    RenderBatch(mainMat, target, syncReadback, 1);
                    RenderTexture.active = target;
                    captureReadback.ReadPixels(new Rect(0, 0, Width, Height), 0, 0, false);
                    captureReadback.Apply(false, false);
                    Color32[] pixels = captureReadback.GetPixels32();
                    if (pixels.Length != Width * Height)
                        throw new InvalidDataException("Capture has an unexpected pixel count for K_max=" + kmax);
                    if (!captures.ContainsKey(kmax))
                    {
                        captures.Add(kmax, pixels);
                        byte[] png = captureReadback.EncodeToPNG();
                        var verify = new Texture2D(2, 2, TextureFormat.RGBA32, false);
                        bool decoded = verify.LoadImage(png, false) && verify.width == Width && verify.height == Height;
                        UnityEngine.Object.DestroyImmediate(verify);
                        if (!decoded) throw new InvalidDataException("PNG validation failed for K_max=" + kmax);
                        File.WriteAllBytes(Path.Combine(stagingDir, "capture_kmax" + kmax + ".png"), png);
                    }

                    bool collectGrid = !observedActiveK.ContainsKey(kmax);
                    if (collectGrid) observedActiveK.Add(kmax, new List<int>());
                    if (collectGrid)
                    {
                    int nonzeroSamples = 0;
                    for (int gy = 0; gy < GridSize; gy++)
                    for (int gx = 0; gx < GridSize; gx++)
                    {
                        int x = Mathf.Clamp((int)((gx + 0.5f) * Width / GridSize), 0, Width - 1);
                        int y = Mathf.Clamp((int)((gy + 0.5f) * Height / GridSize), 0, Height - 1);
                        Vector4 diagnostic = InspectPixel(inspectMat, diagnosticTarget, inspectReadback, x, y);
                        int activeK = Mathf.RoundToInt(diagnostic.y);
                        int numSamples = Mathf.RoundToInt(diagnostic.x);
                        int numSteps = Mathf.RoundToInt(diagnostic.z);
                        int pixelKey = y * Width + x;
                        Vector2Int traceStats;
                        if (traceStatsByPixel.TryGetValue(pixelKey, out traceStats))
                        {
                            if (traceStats.x != numSamples || traceStats.y != numSteps)
                                throw new InvalidDataException("Sample count or ray steps changed across K_max conditions at (" + x + "," + y + ").");
                        }
                        else traceStatsByPixel.Add(pixelKey, new Vector2Int(numSamples, numSteps));
                        float bgWeight = diagnostic.w;
                        Vector4 stats = ReadInspectStats(inspectReadback);
                        int occupied = Mathf.RoundToInt(stats.z);
                        if (activeK < 2 || activeK > kmax || numSamples < 0 || numSamples > 13 || numSteps < 0 ||
                            occupied < 0 || occupied > activeK * 32 || bgWeight < -0.001f || bgWeight > 1.001f)
                            throw new InvalidDataException(string.Format("Implausible inspector result at ({0},{1}) K_max={2}.", x, y, kmax));
                        if (numSamples > 0) nonzeroSamples++;
                        observedActiveK[kmax].Add(activeK);
                        sampleRows.AppendLine(string.Format(CultureInfo.InvariantCulture,
                            "{0},{1},{2},{3},{4},{5},{6},{7},{8:F6}", kmax, x, y, activeK, numSamples,
                            numSteps, occupied, activeK * 32, bgWeight));
                    }
                    if (nonzeroSamples == 0)
                        throw new InvalidDataException("Inspector grid returned no samples for K_max=" + kmax + "; refusing output.");
                    }
                }
            }

            if (captures.Count != 3) throw new InvalidDataException("Missing one or more K-max captures.");
            File.WriteAllText(Path.Combine(stagingDir, "timings.csv"), timingRows.ToString(), Encoding.UTF8);
            File.WriteAllText(Path.Combine(stagingDir, "sampled_pixels.csv"), sampleRows.ToString(), Encoding.UTF8);
            File.WriteAllText(Path.Combine(stagingDir, "quality_vs_kmax16.csv"), BuildQualityCsv(captures), Encoding.UTF8);
            File.WriteAllText(Path.Combine(stagingDir, "environment.txt"), BuildEnvironment(api), Encoding.UTF8);
            ValidateOutputs(stagingDir);
            Directory.Move(stagingDir, finalDir);
            committed = true;
            Debug.Log("[CTSS K-max Benchmark] Complete: " + finalDir);
            foreach (int k in KMaxValues)
            {
                List<int> values = observedActiveK[k];
                Debug.Log(string.Format("[CTSS K-max Benchmark] K_max={0}, observed K_active={1}..{2}",
                    k, Min(values), Max(values)));
            }
        }
        catch (Exception e)
        {
            Debug.LogError("[CTSS K-max Benchmark] FAILED; no result set was committed. " + e);
            throw;
        }
        finally
        {
            RenderTexture.active = prevActive;
            Shader.SetGlobalVector("_ScreenParams", prevScreen);
            QualitySettings.vSyncCount = prevVSync;
            Application.targetFrameRate = prevFps;
            if (mainMat != null) UnityEngine.Object.DestroyImmediate(mainMat);
            if (inspectMat != null) UnityEngine.Object.DestroyImmediate(inspectMat);
            if (target != null) { target.Release(); UnityEngine.Object.DestroyImmediate(target); }
            if (diagnosticTarget != null) { diagnosticTarget.Release(); UnityEngine.Object.DestroyImmediate(diagnosticTarget); }
            if (syncReadback != null) UnityEngine.Object.DestroyImmediate(syncReadback);
            if (captureReadback != null) UnityEngine.Object.DestroyImmediate(captureReadback);
            if (inspectReadback != null) UnityEngine.Object.DestroyImmediate(inspectReadback);
            if (!committed && Directory.Exists(stagingDir)) Directory.Delete(stagingDir, true);
        }
    }

    private static void ConfigureMaterial(Material m)
    {
        m.SetVector("_MousePos", new Vector4(1f, 0f, 0f, 0f));
        m.SetFloat("_CAMERA_STATIC", 1f);
        m.SetFloat("_CAMERA_SPEED", 0.05f);
        m.SetFloat("_CAMERA_SPIN", 0.025f);
        m.SetInt("_AA_FACTOR", 1);
        m.SetInt("_MAX_RAYMARCH_STEPS", 2048);
    }

    private static double RenderBatch(Material mat, RenderTexture rt, Texture2D syncTex, int batchSize)
    {
        RenderTexture previous = RenderTexture.active;
        Stopwatch sw = Stopwatch.StartNew();
        for (int i = 0; i < batchSize; i++) Graphics.Blit(Texture2D.whiteTexture, rt, mat, 0);
        RenderTexture.active = rt;
        GL.Flush();
        syncTex.ReadPixels(new Rect(0, 0, 1, 1), 0, 0, false);
        sw.Stop();
        RenderTexture.active = previous;
        return sw.Elapsed.TotalMilliseconds / batchSize;
    }

    private static Vector4 InspectPixel(Material mat, RenderTexture rt, Texture2D readback, int x, int y)
    {
        mat.SetVector("_INSPECT_PIXEL", new Vector4(x + 0.5f, y + 0.5f, 0, 0));
        mat.SetVector("_INSPECT_SCREEN", new Vector4(Width, Height, 0, 0));
        RenderTexture previous = RenderTexture.active;
        Graphics.Blit(Texture2D.whiteTexture, rt, mat, 0);
        RenderTexture.active = rt;
        readback.ReadPixels(new Rect(0, 0, 32, 20), 0, 0, false);
        readback.Apply(false, false);
        RenderTexture.active = previous;
        bool flip = Mathf.RoundToInt(readback.GetPixel(16, 18).r) != 1234 &&
                    Mathf.RoundToInt(readback.GetPixel(16, 1).r) == 1234;
        int row = flip ? 3 : 16;
        Color c = readback.GetPixel(16, row);
        if (Mathf.RoundToInt(readback.GetPixel(16, flip ? 1 : 18).r) != 1234)
            throw new InvalidDataException("Inspector sentinel is invalid at sampled pixel (" + x + "," + y + ").");
        return new Vector4(c.r, c.g, c.b, c.a);
    }

    private static Vector4 ReadInspectStats(Texture2D tex)
    {
        bool flip = Mathf.RoundToInt(tex.GetPixel(16, 18).r) != 1234;
        Color c = tex.GetPixel(16, flip ? 3 : 16);
        Color total = tex.GetPixel(16, flip ? 1 : 18);
        return new Vector4(c.r, c.g, total.b, c.a);
    }

    private static int Min(List<int> values) { int n = int.MaxValue; foreach (int v in values) n = Math.Min(n, v); return n; }
    private static int Max(List<int> values) { int n = int.MinValue; foreach (int v in values) n = Math.Max(n, v); return n; }

    private static string BuildQualityCsv(Dictionary<int, Color32[]> captures)
    {
        Color32[] reference = captures[16];
        var sb = new StringBuilder();
        sb.AppendLine("k_max,reference_k_max,comparison_pixels,rmse_rgb_normalized,psnr_db,reference_note");
        for (int n = 0; n < 2; n++)
        {
            int k = n == 0 ? 4 : 8;
            Color32[] image = captures[k];
            double sumSq = 0;
            for (int i = 0; i < image.Length; i++)
            {
                double dr = (image[i].r - reference[i].r) / 255.0;
                double dg = (image[i].g - reference[i].g) / 255.0;
                double db = (image[i].b - reference[i].b) / 255.0;
                sumSq += dr * dr + dg * dg + db * db;
            }
            double mse = sumSq / (image.Length * 3.0);
            double rmse = Math.Sqrt(mse);
            double psnr = mse == 0 ? double.PositiveInfinity : -10.0 * Math.Log10(mse);
            sb.AppendLine(string.Format(CultureInfo.InvariantCulture,
                "{0},16,{1},{2:F8},{3},K_max=16 is a comparative reference, not optical ground truth",
                k, image.Length, rmse, double.IsPositiveInfinity(psnr) ? "Infinity" : psnr.ToString("F4", CultureInfo.InvariantCulture)));
        }
        return sb.ToString();
    }

    private static string BuildEnvironment(string api)
    {
        return "Unity version: " + Application.unityVersion + "\n" +
               "Operating system: " + SystemInfo.operatingSystem + "\n" +
               "CPU: " + SystemInfo.processorType + "\n" +
               "Logical CPU cores: " + SystemInfo.processorCount + "\n" +
               "GPU: " + SystemInfo.graphicsDeviceName + "\n" +
               "Graphics memory (MB): " + SystemInfo.graphicsMemorySize + "\n" +
               "Graphics API: " + api + "\n" +
               "Resolution: 1280x720\nRepetitions per K_max: 5\nTimed batches per repetition: 30\nBatch size: 1 render + 1x1 pixel readback\n" +
               "Mode: _CTSS_MODE_TRANSP (CTSS + SER + transparency); AA_FACTOR=1; static camera; base K=8; K_max=4,8,16\n" +
               "Camera input: _MousePos=(1,0,0,0), identical in all conditions\n" +
               "Synchronization/measurement: Stopwatch around Graphics.Blit + GL.Flush + 1x1 Texture2D.ReadPixels. Includes GPU synchronization and pixel transfer/readback; this is not pure GPU time or real application FPS. FPS column is the reciprocal of mean synchronized batch time.\n";
    }

    private static void ValidateOutputs(string dir)
    {
        string[] files = { "timings.csv", "quality_vs_kmax16.csv", "sampled_pixels.csv", "environment.txt",
            "capture_kmax4.png", "capture_kmax8.png", "capture_kmax16.png" };
        foreach (string file in files)
            if (!File.Exists(Path.Combine(dir, file)) || new FileInfo(Path.Combine(dir, file)).Length == 0)
                throw new InvalidDataException("Required benchmark artifact missing or empty: " + file);
        string[] timingLines = File.ReadAllLines(Path.Combine(dir, "timings.csv"));
        string[] qualityLines = File.ReadAllLines(Path.Combine(dir, "quality_vs_kmax16.csv"));
        string[] sampledLines = File.ReadAllLines(Path.Combine(dir, "sampled_pixels.csv"));
        if (timingLines[0] != "k_max,repetition,width,height,batch_size,timed_batches,mean_ms,median_ms,p95_ms,fps_from_mean,graphics_api" ||
            qualityLines[0] != "k_max,reference_k_max,comparison_pixels,rmse_rgb_normalized,psnr_db,reference_note" ||
            sampledLines[0] != "k_max,x,y,k_active,num_samples,num_steps,total_occupied,total_slot_capacity,background_weight")
            throw new InvalidDataException("CSV header validation failed.");
        if (timingLines.Length != 16 ||
            qualityLines.Length != 3 || sampledLines.Length != 1 + 3 * GridSize * GridSize)
            throw new InvalidDataException("CSV row count validation failed.");
    }
}
