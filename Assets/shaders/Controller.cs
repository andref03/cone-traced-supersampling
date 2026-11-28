using System;
using UnityEngine;

namespace shaders
{
    public class Controller : MonoBehaviour
    {
        private Material mat;
        private CTSSBenchmark benchmark;
        private Vector4 mousePos = new Vector4(1f, 0f, 0f, 0f);

        [Header("Camera Controls")]
        [Tooltip("Sensibilidade da movimentação da câmera pelas setas do teclado.")]
        [Range(0.05f, 2.5f)]
        [SerializeField] private float cameraMoveSpeed = 0.6f;

        [Header("Benchmark Settings")]
        [SerializeField] private int benchmarkWarmupFrames = 8;
        [SerializeField] private int benchmarkSampleFrames = 40;

        private bool showTrans1 = true;
        private bool showTrans2 = true;
        private bool showTrans3 = true;

        private CTSSVariationPreset[] presets;
        private int activePresetIdx = 0;
        private int comparePairAIdx = 2; // CTSS + SER (Opaque)
        private int comparePairBIdx = 3; // Fixed Transparency Method
        private int customK = 4;

        void Awake()
        {
            this.mat = this.GetComponent<Renderer>().material;
            this.benchmark = this.GetComponent<CTSSBenchmark>() ?? this.gameObject.AddComponent<CTSSBenchmark>();

            if (this.mat.HasProperty("_MousePos"))
            {
                this.mousePos = this.mat.GetVector("_MousePos");
                if (this.mousePos == Vector4.zero)
                    this.mousePos = new Vector4(1f, 0f, 0f, 0f);
            }
            this.mat.SetVector("_MousePos", this.mousePos);

            if (this.mat.HasProperty("_SHOW_TRANS_1"))
                showTrans1 = this.mat.GetFloat("_SHOW_TRANS_1") > 0.5f;
            if (this.mat.HasProperty("_SHOW_TRANS_2"))
                showTrans2 = this.mat.GetFloat("_SHOW_TRANS_2") > 0.5f;
            if (this.mat.HasProperty("_SHOW_TRANS_3"))
                showTrans3 = this.mat.GetFloat("_SHOW_TRANS_3") > 0.5f;

            SyncStateFromMaterial();
        }

        private bool IsCurrentSceneTransparent()
        {
            string sname = (mat != null && mat.shader != null) ? mat.shader.name : "";
            return sname.Contains("transparency");
        }

        private string CurrentSceneShortName()
        {
            string sname = (mat != null && mat.shader != null) ? mat.shader.name : "unknown";
            return sname.Replace("Unlit/", "");
        }

        private void SyncStateFromMaterial()
        {
            bool isTransp = IsCurrentSceneTransparent();
            presets = CTSSVariationPreset.BuildCatalog(isTransp);
            customK = (mat != null && mat.HasProperty("_TRANSPARENCY_K")) ? mat.GetInt("_TRANSPARENCY_K") : 4;

            activePresetIdx = Mathf.Max(0, presets.Length - 3);
            if (isTransp)
            {
                comparePairAIdx = 2; // CTSS + SER (Opaque)
                comparePairBIdx = 3; // Fixed Transparency Method
            }
            else
            {
                comparePairAIdx = 0; // Sphere Trace
                comparePairBIdx = 2; // CTSS + SER
            }

            ApplyActiveStateToMaterial();
        }

        private void ApplyActiveStateToMaterial()
        {
            if (mat == null || presets == null || presets.Length == 0) return;
            activePresetIdx = Mathf.Clamp(activePresetIdx, 0, presets.Length - 1);
            presets[activePresetIdx].ApplyToMaterial(mat, customK);
        }

        public static int GetUnixTime()
        {
            return (int)(DateTime.UtcNow - new DateTime(1970, 1, 1)).TotalSeconds;
        }

        void Update()
        {
            if (benchmark != null && benchmark.IsRunning) return;

            float currentSpeed = cameraMoveSpeed;
            if (Input.GetKey(KeyCode.LeftShift) || Input.GetKey(KeyCode.RightShift))
                currentSpeed *= 2.0f;

            bool cameraMoved = false;
            if (Input.GetKey(KeyCode.LeftArrow)) { this.mousePos.x += currentSpeed * Time.deltaTime; cameraMoved = true; }
            if (Input.GetKey(KeyCode.RightArrow)) { this.mousePos.x -= currentSpeed * Time.deltaTime; cameraMoved = true; }
            if (Input.GetKey(KeyCode.UpArrow)) { this.mousePos.y += currentSpeed * Time.deltaTime; cameraMoved = true; }
            if (Input.GetKey(KeyCode.DownArrow)) { this.mousePos.y -= currentSpeed * Time.deltaTime; cameraMoved = true; }

            if (cameraMoved)
            {
                this.mousePos.y = Mathf.Clamp(this.mousePos.y, -0.3f, 1.25f);
                this.mat.SetVector("_MousePos", this.mousePos);
            }

            if (Input.GetKeyDown(KeyCode.S))
            {
                string path = "screenshot-" + GetUnixTime() + ".png";
                ScreenCapture.CaptureScreenshot(path);
                Debug.Log("Saved screenshot " + path);
            }

            if (Input.GetKeyDown(KeyCode.R))
            {
                this.mousePos = new Vector4(1f, 0f, 0f, 0f);
                this.mat.SetVector("_MousePos", this.mousePos);
            }

            if (Input.GetKeyDown(KeyCode.Equals) || Input.GetKeyDown(KeyCode.KeypadPlus))
                cameraMoveSpeed = Mathf.Min(2.5f, cameraMoveSpeed + 0.1f);
            if (Input.GetKeyDown(KeyCode.Minus) || Input.GetKeyDown(KeyCode.KeypadMinus))
                cameraMoveSpeed = Mathf.Max(0.05f, cameraMoveSpeed - 0.1f);

            if (Input.GetKeyDown(KeyCode.T) && IsCurrentSceneTransparent() && presets.Length >= 4)
            {
                activePresetIdx = (activePresetIdx == 3) ? 2 : 3;
                ApplyActiveStateToMaterial();
            }

            if (Input.GetKeyDown(KeyCode.B))
            {
                TriggerBenchmark(false);
            }

            if (Input.GetKeyDown(KeyCode.G))
            {
                TriggerBenchmark(true);
            }

            if (Input.GetKeyDown(KeyCode.Alpha1)) SwitchShader("Unlit/primitives");
            if (Input.GetKeyDown(KeyCode.Alpha2)) SwitchShader("Unlit/transparency");
            if (Input.GetKeyDown(KeyCode.Alpha3)) SwitchShader("Unlit/sponza");
            if (Input.GetKeyDown(KeyCode.Alpha4)) SwitchShader("Unlit/grid_box");
            if (Input.GetKeyDown(KeyCode.Alpha5)) SwitchShader("Unlit/transparency_layers");
            if (Input.GetKeyDown(KeyCode.Alpha6)) SwitchShader("Unlit/transparency_row");
            if (Input.GetKeyDown(KeyCode.Alpha7)) SwitchShader("Unlit/transparency_9layers");

            if (Input.GetKeyDown(KeyCode.J)) ToggleLayer(1);
            if (Input.GetKeyDown(KeyCode.K)) ToggleLayer(2);
            if (Input.GetKeyDown(KeyCode.L)) ToggleLayer(3);
            if (Input.GetKeyDown(KeyCode.Alpha0))
            {
                bool anyOn = showTrans1 || showTrans2 || showTrans3;
                showTrans1 = !anyOn; showTrans2 = !anyOn; showTrans3 = !anyOn;
                this.mat.SetFloat("_SHOW_TRANS_1", showTrans1 ? 1f : 0f);
                this.mat.SetFloat("_SHOW_TRANS_2", showTrans2 ? 1f : 0f);
                this.mat.SetFloat("_SHOW_TRANS_3", showTrans3 ? 1f : 0f);
            }
        }

        private void SwitchShader(string shaderName)
        {
            var s = Shader.Find(shaderName);
            if (s != null)
            {
                this.mat.shader = s;
                SyncStateFromMaterial();
                Debug.Log("Cena trocada: " + shaderName);
            }
        }

        private void ToggleLayer(int idx)
        {
            if (idx == 1) { showTrans1 = !showTrans1; mat.SetFloat("_SHOW_TRANS_1", showTrans1 ? 1f : 0f); }
            if (idx == 2) { showTrans2 = !showTrans2; mat.SetFloat("_SHOW_TRANS_2", showTrans2 ? 1f : 0f); }
            if (idx == 3) { showTrans3 = !showTrans3; mat.SetFloat("_SHOW_TRANS_3", showTrans3 ? 1f : 0f); }
        }

        private void TriggerBenchmark(bool withScreenshots, CTSSVariationPreset[] overrideList = null, int columns = 3)
        {
            if (benchmark == null || benchmark.IsRunning) return;
            CTSSVariationPreset[] list = overrideList ?? presets;
            benchmark.RunBenchmark(
                mat, CurrentSceneShortName(), customK, list,
                benchmarkWarmupFrames, benchmarkSampleFrames, withScreenshots, columns,
                ApplyActiveStateToMaterial);
        }

        void OnGUI()
        {
            if (benchmark != null && benchmark.HideOverlayForCapture) return;
            if (presets == null || presets.Length == 0) return;

            GUILayout.BeginArea(new Rect(12, 12, 340, 520), GUI.skin.box);
            GUILayout.Label($"<b>CTSS Controller</b> ({CurrentSceneShortName()})");

            if (benchmark != null && benchmark.IsRunning)
            {
                GUILayout.Label($"<b>Benchmark running:</b> {benchmark.StatusMessage}");
                GUILayout.EndArea();
                return;
            }

            GUILayout.Label("<b>Active Preset:</b>");
            GUILayout.BeginHorizontal();
            if (GUILayout.Button("<", GUILayout.Width(28)))
            {
                activePresetIdx = (activePresetIdx + presets.Length - 1) % presets.Length;
                ApplyActiveStateToMaterial();
            }
            GUILayout.Label(presets[activePresetIdx].name);
            if (GUILayout.Button(">", GUILayout.Width(28)))
            {
                activePresetIdx = (activePresetIdx + 1) % presets.Length;
                ApplyActiveStateToMaterial();
            }
            GUILayout.EndHorizontal();

            GUILayout.Space(6);
            GUILayout.Label("<b>Side-by-Side Comparison & Benchmark:</b>");
            GUILayout.BeginHorizontal();
            if (GUILayout.Button("< A", GUILayout.Width(34))) comparePairAIdx = (comparePairAIdx + presets.Length - 1) % presets.Length;
            GUILayout.Label($"A: {presets[comparePairAIdx].name}");
            if (GUILayout.Button("A >", GUILayout.Width(34))) comparePairAIdx = (comparePairAIdx + 1) % presets.Length;
            GUILayout.EndHorizontal();

            GUILayout.BeginHorizontal();
            if (GUILayout.Button("< B", GUILayout.Width(34))) comparePairBIdx = (comparePairBIdx + presets.Length - 1) % presets.Length;
            GUILayout.Label($"B: {presets[comparePairBIdx].name}");
            if (GUILayout.Button("B >", GUILayout.Width(34))) comparePairBIdx = (comparePairBIdx + 1) % presets.Length;
            GUILayout.EndHorizontal();

            if (GUILayout.Button("Side-by-Side Pair Screenshot (A vs B)"))
            {
                TriggerBenchmark(true, new[] { presets[comparePairAIdx], presets[comparePairBIdx] }, 2);
            }
            if (GUILayout.Button("Side-by-Side Suite Screenshots [G]"))
            {
                TriggerBenchmark(true, presets, 3);
            }
            if (GUILayout.Button("Run Isolated Benchmark CSV Only [B]"))
            {
                TriggerBenchmark(false, presets, 3);
            }

            if (benchmark != null && !string.IsNullOrEmpty(benchmark.LastOutputPath))
            {
                GUILayout.Label($"<size=10>Last: {benchmark.LastOutputPath}</size>");
            }

            GUILayout.Space(6);
            GUILayout.Label("<b>Camadas (Cena 6 Fileira):</b>");
            GUILayout.BeginHorizontal();
            if (GUILayout.Button($"L1:{(showTrans1 ? "ON" : "OFF")} [J]")) ToggleLayer(1);
            if (GUILayout.Button($"L2:{(showTrans2 ? "ON" : "OFF")} [K]")) ToggleLayer(2);
            if (GUILayout.Button($"L3:{(showTrans3 ? "ON" : "OFF")} [L]")) ToggleLayer(3);
            GUILayout.EndHorizontal();

            GUILayout.Space(4);
            GUILayout.Label("<b>Cenas:</b>");
            GUILayout.BeginHorizontal();
            if (GUILayout.Button("Prim(1)")) SwitchShader("Unlit/primitives");
            if (GUILayout.Button("Base(2)")) SwitchShader("Unlit/transparency");
            if (GUILayout.Button("2Lay(5)")) SwitchShader("Unlit/transparency_layers");
            if (GUILayout.Button("3Row(6)")) SwitchShader("Unlit/transparency_row");
            if (GUILayout.Button("9Lay(7)")) SwitchShader("Unlit/transparency_9layers");
            GUILayout.EndHorizontal();

            GUILayout.Space(4);
            GUILayout.BeginHorizontal();
            GUILayout.Label($"Cam Speed: {cameraMoveSpeed:F2}", GUILayout.Width(110));
            if (GUILayout.Button("-", GUILayout.Width(26))) cameraMoveSpeed = Mathf.Max(0.05f, cameraMoveSpeed - 0.1f);
            if (GUILayout.Button("+", GUILayout.Width(26))) cameraMoveSpeed = Mathf.Min(2.5f, cameraMoveSpeed + 0.1f);
            GUILayout.EndHorizontal();
            cameraMoveSpeed = GUILayout.HorizontalSlider(cameraMoveSpeed, 0.05f, 2.5f);

            GUILayout.EndArea();
        }
    }
}
