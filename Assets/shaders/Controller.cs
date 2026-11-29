using System;
using UnityEngine;

namespace shaders
{
    public class Controller : MonoBehaviour
    {
        public const string KW_ST       = "_CTSS_MODE_ST";
        public const string KW_CTSS     = "_CTSS_MODE_CTSS";
        public const string KW_CTSS_SER = "_CTSS_MODE_CTSS_SER";
        public const string KW_TRANSP   = "_CTSS_MODE_TRANSP";

        private static readonly string[] AllModeKeywords = { KW_ST, KW_CTSS, KW_CTSS_SER, KW_TRANSP };

        private Material mat;
        private CTSSBenchmark benchmark;
        private CTSSPixelInspector inspector;
        private Vector4 mousePos = new Vector4(1f, 0f, 0f, 0f);

        [Header("Camera Controls")]
        [Range(0.05f, 2.5f)]
        [SerializeField] private float cameraMoveSpeed = 0.6f;

        private bool useCTSS = true;
        private bool useSER = true;
        private bool useTransparency = true;
        private int aaFactor = 1;

        private bool showTrans1 = true;
        private bool showTrans2 = true;
        private bool showTrans3 = true;

        private float smoothedMs = 16.6f;

        public Material ActiveMaterial => mat;
        public string ActiveSceneShortName => CurrentSceneShortName();
        public bool IsTransparentScene => IsCurrentSceneTransparent();
        public string CurrentModeKeyword => ActiveModeKeyword();

        public static void SetModeKeyword(Material m, string activeKeyword)
        {
            if (m == null) return;
            for (int i = 0; i < AllModeKeywords.Length; i++)
                m.DisableKeyword(AllModeKeywords[i]);
            if (!string.IsNullOrEmpty(activeKeyword))
                m.EnableKeyword(activeKeyword);
        }

        void Awake()
        {
            var rend = GetComponent<Renderer>();
            if (rend == null) return;
            mat = rend.material;

            if (mat.HasProperty("_MousePos"))
            {
                mousePos = mat.GetVector("_MousePos");
                if (mousePos == Vector4.zero)
                    mousePos = new Vector4(1f, 0f, 0f, 0f);
                mat.SetVector("_MousePos", mousePos);
            }

            SyncFromMaterial();

            benchmark = GetComponent<CTSSBenchmark>();
            if (benchmark == null)
                benchmark = gameObject.AddComponent<CTSSBenchmark>();
            benchmark.Bind(this);

            inspector = GetComponent<CTSSPixelInspector>();
            if (inspector == null)
                inspector = gameObject.AddComponent<CTSSPixelInspector>();
            inspector.Bind(this);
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

        private string ActiveModeKeyword()
        {
            if (!useCTSS) return KW_ST;
            if (!useSER) return KW_CTSS;
            if (useTransparency && IsCurrentSceneTransparent()) return KW_TRANSP;
            return KW_CTSS_SER;
        }

        private string ActiveModeLabel()
        {
            if (!useCTSS) return aaFactor > 1 ? $"SSAA {aaFactor}x{aaFactor} ({aaFactor * aaFactor}spp)" : "SphereTrace (1spp)";
            if (!useSER) return "CTSS Only";
            if (useTransparency && IsCurrentSceneTransparent()) return "CTSS + SER + Transp (SkipMask+DynK)";
            return "CTSS + SER";
        }

        private void SyncFromMaterial()
        {
            if (mat == null) return;
            useTransparency = IsCurrentSceneTransparent();
            if (mat.HasProperty("_AA_FACTOR")) aaFactor = Mathf.Clamp(mat.GetInt("_AA_FACTOR"), 1, 4);
            if (mat.HasProperty("_SHOW_TRANS_1")) showTrans1 = mat.GetFloat("_SHOW_TRANS_1") > 0.5f;
            if (mat.HasProperty("_SHOW_TRANS_2")) showTrans2 = mat.GetFloat("_SHOW_TRANS_2") > 0.5f;
            if (mat.HasProperty("_SHOW_TRANS_3")) showTrans3 = mat.GetFloat("_SHOW_TRANS_3") > 0.5f;
            ApplyStateToMaterial();
        }

        public void ApplyStateToMaterial()
        {
            if (mat == null) return;
            SetModeKeyword(mat, ActiveModeKeyword());
            if (mat.HasProperty("_AA_FACTOR")) mat.SetInt("_AA_FACTOR", aaFactor);
            if (mat.HasProperty("_SHOW_TRANS_1")) mat.SetFloat("_SHOW_TRANS_1", showTrans1 ? 1f : 0f);
            if (mat.HasProperty("_SHOW_TRANS_2")) mat.SetFloat("_SHOW_TRANS_2", showTrans2 ? 1f : 0f);
            if (mat.HasProperty("_SHOW_TRANS_3")) mat.SetFloat("_SHOW_TRANS_3", showTrans3 ? 1f : 0f);
            if (mat.HasProperty("_MousePos")) mat.SetVector("_MousePos", mousePos);
            inspector?.ReInspectIfOpen();
        }

        public void SwitchSceneByShader(string shaderName)
        {
            var s = Shader.Find(shaderName);
            if (s == null)
            {
                Debug.LogWarning("Shader not found: " + shaderName);
                return;
            }
            mat.shader = s;
            mat.SetVector("_MousePos", mousePos);
            SyncFromMaterial();
        }

        public static int GetUnixTime()
        {
            return (int)(DateTime.UtcNow - new DateTime(1970, 1, 1)).TotalSeconds;
        }

        void Update()
        {
            smoothedMs = Mathf.Lerp(smoothedMs, Time.unscaledDeltaTime * 1000f, 0.1f);

            if (mat == null) return;
            if (benchmark != null && benchmark.IsRunning) return;

            float speed = cameraMoveSpeed * ((Input.GetKey(KeyCode.LeftShift) || Input.GetKey(KeyCode.RightShift)) ? 2f : 1f);
            bool moved = false;
            if (Input.GetKey(KeyCode.LeftArrow))  { mousePos.x += speed * Time.deltaTime; moved = true; }
            if (Input.GetKey(KeyCode.RightArrow)) { mousePos.x -= speed * Time.deltaTime; moved = true; }
            if (Input.GetKey(KeyCode.UpArrow))    { mousePos.y += speed * Time.deltaTime; moved = true; }
            if (Input.GetKey(KeyCode.DownArrow))  { mousePos.y -= speed * Time.deltaTime; moved = true; }

            if (moved)
            {
                mousePos.y = Mathf.Clamp(mousePos.y, -0.3f, 1.25f);
                mat.SetVector("_MousePos", mousePos);
                inspector?.ReInspectIfOpen();
            }

            if (Input.GetKeyDown(KeyCode.Escape) && inspector != null && inspector.IsOpen)
                inspector.Close();

            // Right-click on viewport to inspect K-bitmask occupancy matrix at that pixel
            if (Input.GetMouseButtonDown(1) && inspector != null)
            {
                Vector2 mp = Input.mousePosition;
                float guiY = Screen.height - mp.y;
                bool overCtrl = new Rect(12, 12, 330, 285).Contains(new Vector2(mp.x, guiY));
                if (!overCtrl && !inspector.IsPointerOverPanel(mp))
                    inspector.InspectPixel(Mathf.RoundToInt(mp.x), Mathf.RoundToInt(mp.y));
            }

            if (Input.GetKeyDown(KeyCode.R))
            {
                mousePos = new Vector4(1f, 0f, 0f, 0f);
                mat.SetVector("_MousePos", mousePos);
                inspector?.ReInspectIfOpen();
            }

            if (Input.GetKeyDown(KeyCode.S))
            {
                string path = "screenshot-" + GetUnixTime() + ".png";
                ScreenCapture.CaptureScreenshot(path);
                Debug.Log("Saved screenshot " + path);
            }

            if (Input.GetKeyDown(KeyCode.C)) { useCTSS = !useCTSS; ApplyStateToMaterial(); }
            if (Input.GetKeyDown(KeyCode.E)) { useSER = !useSER; ApplyStateToMaterial(); }
            if (Input.GetKeyDown(KeyCode.T) && IsCurrentSceneTransparent()) { useTransparency = !useTransparency; ApplyStateToMaterial(); }
            if (Input.GetKeyDown(KeyCode.A))
            {
                aaFactor = (aaFactor == 1) ? 2 : (aaFactor == 2 ? 4 : 1);
                ApplyStateToMaterial();
            }
            if (Input.GetKeyDown(KeyCode.B) && benchmark != null) benchmark.TogglePanel();

            if (Input.GetKeyDown(KeyCode.Alpha1)) SwitchSceneByShader("Unlit/primitives");
            if (Input.GetKeyDown(KeyCode.Alpha2)) SwitchSceneByShader("Unlit/transparency");
            if (Input.GetKeyDown(KeyCode.Alpha3)) SwitchSceneByShader("Unlit/sponza");
            if (Input.GetKeyDown(KeyCode.Alpha4)) SwitchSceneByShader("Unlit/grid_box");
            if (Input.GetKeyDown(KeyCode.Alpha5)) SwitchSceneByShader("Unlit/transparency_layers");
            if (Input.GetKeyDown(KeyCode.Alpha6)) SwitchSceneByShader("Unlit/transparency_row");
            if (Input.GetKeyDown(KeyCode.Alpha7)) SwitchSceneByShader("Unlit/transparency_9layers");

            if (Input.GetKeyDown(KeyCode.J)) { showTrans1 = !showTrans1; ApplyStateToMaterial(); }
            if (Input.GetKeyDown(KeyCode.K)) { showTrans2 = !showTrans2; ApplyStateToMaterial(); }
            if (Input.GetKeyDown(KeyCode.L)) { showTrans3 = !showTrans3; ApplyStateToMaterial(); }
            if (Input.GetKeyDown(KeyCode.Alpha0))
            {
                bool any = showTrans1 || showTrans2 || showTrans3;
                showTrans1 = showTrans2 = showTrans3 = !any;
                ApplyStateToMaterial();
            }
        }

        void OnGUI()
        {
            if (benchmark != null && benchmark.HideHUD) return;

            GUILayout.BeginArea(new Rect(12, 12, 330, 285), GUI.skin.box);
            GUILayout.Label($"<b>CTSS Clean</b> ({CurrentSceneShortName()}) — {smoothedMs:F1} ms ({1000f / Mathf.Max(0.1f, smoothedMs):F0} FPS)");
            GUILayout.Label($"Mode: <b>{ActiveModeLabel()}</b> | API: {SystemInfo.graphicsDeviceType}");
            GUILayout.Label("<size=10>Clique Direito: Inspecionar matriz K-bitmasks</size>");

            GUILayout.BeginHorizontal();
            if (GUILayout.Button($"CTSS:{(useCTSS ? "ON" : "OFF")} [C]")) { useCTSS = !useCTSS; ApplyStateToMaterial(); }
            if (GUILayout.Button($"SER:{(useSER ? "ON" : "OFF")} [E]")) { useSER = !useSER; ApplyStateToMaterial(); }
            if (IsCurrentSceneTransparent())
            {
                if (GUILayout.Button($"Transp:{(useTransparency ? "ON" : "OFF")} [T]")) { useTransparency = !useTransparency; ApplyStateToMaterial(); }
            }
            GUILayout.EndHorizontal();

            GUILayout.BeginHorizontal();
            if (GUILayout.Button($"AA: {aaFactor}x{aaFactor} [A]"))
            {
                aaFactor = (aaFactor == 1) ? 2 : (aaFactor == 2 ? 4 : 1);
                ApplyStateToMaterial();
            }
            if (GUILayout.Button("Reset [R]")) { mousePos = new Vector4(1f, 0f, 0f, 0f); mat.SetVector("_MousePos", mousePos); inspector?.ReInspectIfOpen(); }
            if (GUILayout.Button("Shot [S]")) ScreenCapture.CaptureScreenshot("screenshot-" + GetUnixTime() + ".png");
            if (GUILayout.Button((benchmark != null && benchmark.PanelOpen) ? "<b>Bench [B]</b>" : "Bench [B]"))
                benchmark?.TogglePanel();
            GUILayout.EndHorizontal();

            if (CurrentSceneShortName() == "transparency_row")
            {
                GUILayout.BeginHorizontal();
                GUILayout.Label("Layers:", GUILayout.Width(50));
                if (GUILayout.Button($"L1:{(showTrans1 ? "ON" : "OFF")} [J]")) { showTrans1 = !showTrans1; ApplyStateToMaterial(); }
                if (GUILayout.Button($"L2:{(showTrans2 ? "ON" : "OFF")} [K]")) { showTrans2 = !showTrans2; ApplyStateToMaterial(); }
                if (GUILayout.Button($"L3:{(showTrans3 ? "ON" : "OFF")} [L]")) { showTrans3 = !showTrans3; ApplyStateToMaterial(); }
                GUILayout.EndHorizontal();
            }

            GUILayout.Label("<b>Scenes (1..7):</b>");
            GUILayout.BeginHorizontal();
            if (GUILayout.Button("Prim(1)")) SwitchSceneByShader("Unlit/primitives");
            if (GUILayout.Button("Base(2)")) SwitchSceneByShader("Unlit/transparency");
            if (GUILayout.Button("Sponza(3)")) SwitchSceneByShader("Unlit/sponza");
            if (GUILayout.Button("Grid(4)")) SwitchSceneByShader("Unlit/grid_box");
            GUILayout.EndHorizontal();
            GUILayout.BeginHorizontal();
            if (GUILayout.Button("2Lay(5)")) SwitchSceneByShader("Unlit/transparency_layers");
            if (GUILayout.Button("3Row(6)")) SwitchSceneByShader("Unlit/transparency_row");
            if (GUILayout.Button("9Lay(7)")) SwitchSceneByShader("Unlit/transparency_9layers");
            GUILayout.EndHorizontal();
            GUILayout.EndArea();
        }
    }
}
