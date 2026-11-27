using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Text;
using UnityEngine;

namespace shaders
{
    public struct BenchmarkStats
    {
        public string scene;
        public string method;
        public string keyword;
        public int width;
        public int height;
        public double meanMs;
        public double medianMs;
        public double minMs;
        public double maxMs;
        public double p95Ms;
        public double p99Ms;
        public double fps;
        public string timingSource;
    }

    /// <summary>
    /// Isolated GPU/Frame Benchmark & Side-by-Side Labeled Screenshot Runner for Unity.
    /// </summary>
    public class CTSSBenchmark : MonoBehaviour
    {
        public bool IsRunning { get; private set; }
        public bool HideOverlayForCapture { get; private set; }
        public string StatusMessage { get; private set; } = "Idle";
        public string LastOutputPath { get; private set; } = "";

        private readonly FrameTiming[] frameTimings = new FrameTiming[4];

        public void RunBenchmark(
            Material mat,
            string sceneName,
            int baseK,
            CTSSVariationPreset[] presets,
            int warmupFrames,
            int sampleFrames,
            bool captureScreenshots,
            int gridColumns,
            Action restoreOriginalState)
        {
            if (IsRunning || mat == null || presets == null || presets.Length == 0) return;
            StartCoroutine(RunSuiteCoroutine(
                mat, sceneName, baseK, presets, warmupFrames, sampleFrames, captureScreenshots, gridColumns, restoreOriginalState));
        }

        private IEnumerator RunSuiteCoroutine(
            Material mat,
            string sceneName,
            int baseK,
            CTSSVariationPreset[] presets,
            int warmupFrames,
            int sampleFrames,
            bool captureScreenshots,
            int gridColumns,
            Action restoreOriginalState)
        {
            IsRunning = true;
            string timestamp = DateTime.Now.ToString("yyyyMMdd_HHmmss");
            string benchDir = Path.GetFullPath(Path.Combine(Application.dataPath, "..", "benchmarks"));
            if (!Directory.Exists(benchDir)) Directory.CreateDirectory(benchDir);

            string sessionDir = captureScreenshots
                ? Path.Combine(benchDir, $"compare_{sceneName}_{timestamp}")
                : benchDir;
            if (captureScreenshots && !Directory.Exists(sessionDir)) Directory.CreateDirectory(sessionDir);

            var allStats = new List<BenchmarkStats>();
            var capturedPanels = new List<Texture2D>();
            var summaryTxt = new StringBuilder();

            int capW = Mathf.Max(320, Screen.width);
            int capH = Mathf.Max(180, Screen.height);

            for (int pIdx = 0; pIdx < presets.Length; pIdx++)
            {
                CTSSVariationPreset preset = presets[pIdx];
                StatusMessage = $"[{pIdx + 1}/{presets.Length}] {preset.name}";
                preset.ApplyToMaterial(mat, baseK);

                for (int w = 0; w < warmupFrames; w++)
                {
                    yield return new WaitForEndOfFrame();
                }

                var gpuTimes = new List<double>(sampleFrames);
                var wallTimes = new List<double>(sampleFrames);
                var sw = new Stopwatch();

                for (int f = 0; f < sampleFrames; f++)
                {
                    sw.Restart();
                    yield return new WaitForEndOfFrame();
                    sw.Stop();
                    wallTimes.Add(sw.Elapsed.TotalMilliseconds);

                    FrameTimingManager.CaptureFrameTimings();
                    uint count = FrameTimingManager.GetLatestTimings((uint)frameTimings.Length, frameTimings);
                    if (count > 0 && frameTimings[0].gpuFrameTime > 0.0)
                    {
                        gpuTimes.Add(frameTimings[0].gpuFrameTime);
                    }
                }

                bool hasGpuTiming = gpuTimes.Count >= Mathf.Max(3, sampleFrames / 2);
                List<double> used = hasGpuTiming ? gpuTimes : wallTimes;
                string source = hasGpuTiming ? "GPU" : "Frame";

                BenchmarkStats st = ComputeStats(sceneName, preset, Screen.width, Screen.height, used, source);
                allStats.Add(st);
                UnityEngine.Debug.Log(
                    $"[CTSS Benchmark] {st.scene} | {st.method} ({st.keyword}) | {st.timingSource} Mean={st.meanMs:F3} ms | Med={st.medianMs:F3} ms | P95={st.p95Ms:F3} ms | {st.fps:F1} FPS");

                if (captureScreenshots)
                {
                    Texture2D raw = null;
                    if (!Application.isBatchMode)
                    {
                        HideOverlayForCapture = true;
                        yield return new WaitForEndOfFrame();
                        raw = ScreenCapture.CaptureScreenshotAsTexture();
                        HideOverlayForCapture = false;
                        capW = raw.width;
                        capH = raw.height;
                    }
                    else
                    {
                        raw = CaptureCleanRenderFallback(mat, capW, capH);
                    }

                    string[] labelLines = CTSSVariationPreset.FormatPropertyLines(
                        preset, mat, sceneName, capW, capH, st.meanMs, st.fps, st.timingSource);

                    Color32 accent = preset.bitmask == BitmaskMode.DynamicMult
                        ? new Color32(16, 185, 129, 255)
                        : (preset.bitmask == BitmaskMode.FixedSpillover ? new Color32(56, 189, 248, 255) : new Color32(245, 158, 11, 255));

                    Texture2D labeled = CTSSLabelRenderer.AttachLabelHeader(raw, labelLines, accent);
                    Destroy(raw);

                    string safeName = SanitizeFileName($"{pIdx + 1:D2}_{preset.name}");
                    string pngPath = Path.Combine(sessionDir, $"{safeName}.png");
                    CTSSLabelRenderer.SavePng(labeled, pngPath);
                    capturedPanels.Add(labeled);

                    summaryTxt.AppendLine($"=== {safeName} ===");
                    for (int l = 0; l < labelLines.Length; l++) summaryTxt.AppendLine(labelLines[l]);
                    summaryTxt.AppendLine();
                }
            }

            string csvPath = Path.Combine(captureScreenshots ? sessionDir : benchDir, $"unity_bench_{sceneName}_{timestamp}.csv");
            WriteCsv(csvPath, allStats);

            if (captureScreenshots && capturedPanels.Count > 0)
            {
                Texture2D sheet = CTSSLabelRenderer.StitchSideBySideGrid(capturedPanels, gridColumns, 10);
                string sheetPath = Path.Combine(sessionDir, "comparison_side_by_side.png");
                CTSSLabelRenderer.SavePng(sheet, sheetPath);
                File.WriteAllText(Path.Combine(sessionDir, "properties_summary.txt"), summaryTxt.ToString());
                LastOutputPath = sheetPath;

                Destroy(sheet);
                for (int i = 0; i < capturedPanels.Count; i++) Destroy(capturedPanels[i]);
                UnityEngine.Debug.Log($"[CTSS Side-by-Side] Saved comparison sheet: {sheetPath} & CSV: {csvPath}");
            }
            else
            {
                LastOutputPath = csvPath;
                UnityEngine.Debug.Log($"[CTSS Benchmark] Saved CSV: {csvPath}");
            }

            restoreOriginalState?.Invoke();
            HideOverlayForCapture = false;
            StatusMessage = $"Done -> {LastOutputPath}";
            IsRunning = false;
        }

        private static Texture2D CaptureCleanRenderFallback(Material mat, int width, int height)
        {
            RenderTexture rt = RenderTexture.GetTemporary(width, height, 24, RenderTextureFormat.ARGB32);
            RenderTexture prevActive = RenderTexture.active;

            Graphics.Blit(Texture2D.whiteTexture, rt, mat);

            RenderTexture.active = rt;
            Texture2D tex = new Texture2D(width, height, TextureFormat.RGBA32, false);
            tex.ReadPixels(new Rect(0, 0, width, height), 0, 0);
            tex.Apply();

            RenderTexture.active = prevActive;
            RenderTexture.ReleaseTemporary(rt);
            return tex;
        }

        private static BenchmarkStats ComputeStats(
            string sceneName, CTSSVariationPreset preset, int w, int h, List<double> samples, string timingSource)
        {
            samples.Sort();
            double sum = 0.0;
            for (int i = 0; i < samples.Count; i++) sum += samples[i];
            double mean = sum / samples.Count;
            double med = samples[samples.Count / 2];
            double minV = samples[0];
            double maxV = samples[samples.Count - 1];
            double p95 = samples[Mathf.Min(samples.Count - 1, (int)(samples.Count * 0.95))];
            double p99 = samples[Mathf.Min(samples.Count - 1, (int)(samples.Count * 0.99))];
            double fps = (mean > 0.0) ? (1000.0 / mean) : 0.0;

            return new BenchmarkStats
            {
                scene = sceneName,
                method = preset.name,
                keyword = preset.keyword,
                width = w,
                height = h,
                meanMs = mean,
                medianMs = med,
                minMs = minV,
                maxMs = maxV,
                p95Ms = p95,
                p99Ms = p99,
                fps = fps,
                timingSource = timingSource
            };
        }

        private static void WriteCsv(string path, List<BenchmarkStats> rows)
        {
            var sb = new StringBuilder();
            sb.AppendLine("Scene,Method,Keyword,Width,Height,TimingSource,Mean_ms,Median_ms,Min_ms,Max_ms,P95_ms,P99_ms,FPS");
            for (int i = 0; i < rows.Count; i++)
            {
                BenchmarkStats r = rows[i];
                sb.AppendLine(string.Format(
                    CultureInfo.InvariantCulture,
                    "{0},\"{1}\",{2},{3},{4},{5},{6:F3},{7:F3},{8:F3},{9:F3},{10:F3},{11:F3},{12:F1}",
                    r.scene, r.method, r.keyword, r.width, r.height, r.timingSource,
                    r.meanMs, r.medianMs, r.minMs, r.maxMs, r.p95Ms, r.p99Ms, r.fps));
            }
            File.WriteAllText(path, sb.ToString());
        }

        private static string SanitizeFileName(string input)
        {
            char[] invalid = Path.GetInvalidFileNameChars();
            var sb = new StringBuilder(input.Length);
            for (int i = 0; i < input.Length; i++)
            {
                char ch = input[i];
                if (ch == ' ' || ch == ':' || ch == '/' || ch == '(' || ch == ')' || Array.IndexOf(invalid, ch) >= 0)
                    sb.Append('_');
                else
                    sb.Append(ch);
            }
            return sb.ToString();
        }
    }
}
