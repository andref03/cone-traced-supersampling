using System;
using System.Collections.Generic;
using UnityEngine;

namespace shaders
{
    public class Controller : MonoBehaviour
    {
        private Material mat;
        private Material inspectMat;
        private Vector4 mousePos = new Vector4(1f, 0f, 0f, 0f);

        [Header("Camera Controls")]
        [Range(0.05f, 2.5f)]
        [SerializeField] private float cameraMoveSpeed = 0.6f;

        private bool useCTSS = true;
        private bool useSER = true;
        private bool useTransparency = true;
        private int transparencyK = 4;

        private bool showTrans1 = true;
        private bool showTrans2 = true;
        private bool showTrans3 = true;

        // Pixel Sample Inspector (zero overhead until clicked)
        private bool inspectMode = false;
        private bool hasInspectData = false;
        private Vector2Int inspectedPixel;
        private string inspectError = "";
        private int selectedSampleIdx = -1;
        private Vector2 inspectorScroll = Vector2.zero;

        private RenderTexture inspectRT;
        private Texture2D inspectReadTex;
        private Texture2D solidTex;

        private struct InspectSample
        {
            public float id;
            public float tIn;
            public float tS;
            public float tOut;
            public float occlusion;
            public float weight;
            public float alpha;
            public Vector2 nor2d;
            public Vector3 nor;
            public Color shadedCol;
            public uint visMask;
            public uint claimedBits;
            public int visPopcnt;
            public int claimedPopcnt;
            public int claimedSlots;
        }

        private int insNumSamples;
        private int insActiveK;
        private int insNumSteps;
        private float insFinalT;
        private float insBgWeight;
        private Color insFinalCol;
        private bool insHasFullHit;
        private bool insHasSecondaryEdge;
        private uint insUnionMask;
        private readonly List<InspectSample> insSamples = new List<InspectSample>(16);

        private static readonly Color[] SamplePalette = new Color[]
        {
            new Color(0.25f, 0.85f, 1.00f),
            new Color(1.00f, 0.65f, 0.20f),
            new Color(0.95f, 0.35f, 0.75f),
            new Color(0.45f, 0.95f, 0.45f),
            new Color(1.00f, 0.90f, 0.25f),
            new Color(0.65f, 0.55f, 1.00f),
            new Color(1.00f, 0.40f, 0.40f),
            new Color(0.30f, 0.90f, 0.80f),
        };

        void Awake()
        {
            Shader.SetGlobalInt("_ZERO", 0);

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

            SyncStateFromMaterial();
        }

        void OnDestroy()
        {
            if (inspectMat != null) Destroy(inspectMat);
            if (inspectRT != null) { inspectRT.Release(); Destroy(inspectRT); }
            if (inspectReadTex != null) Destroy(inspectReadTex);
            if (solidTex != null) Destroy(solidTex);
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
            if (mat == null) return;
            useCTSS = !mat.HasProperty("_USE_CTSS") || mat.GetFloat("_USE_CTSS") > 0.5f;
            useSER = !mat.HasProperty("_USE_SUBPIXEL_EDGE_RESOLVE") || mat.GetFloat("_USE_SUBPIXEL_EDGE_RESOLVE") > 0.5f;
            useTransparency = IsCurrentSceneTransparent() && (!mat.HasProperty("_USE_TRANSPARENCY") || mat.GetFloat("_USE_TRANSPARENCY") > 0.5f);
            transparencyK = mat.HasProperty("_TRANSPARENCY_K") ? Mathf.Clamp(mat.GetInt("_TRANSPARENCY_K"), 2, 16) : 4;

            if (mat.HasProperty("_SHOW_TRANS_1")) showTrans1 = mat.GetFloat("_SHOW_TRANS_1") > 0.5f;
            if (mat.HasProperty("_SHOW_TRANS_2")) showTrans2 = mat.GetFloat("_SHOW_TRANS_2") > 0.5f;
            if (mat.HasProperty("_SHOW_TRANS_3")) showTrans3 = mat.GetFloat("_SHOW_TRANS_3") > 0.5f;

            ApplyStateToMaterial();
        }

        private void ApplyStateToMaterial()
        {
            if (mat == null) return;
            if (mat.HasProperty("_USE_CTSS")) mat.SetFloat("_USE_CTSS", useCTSS ? 1f : 0f);
            if (mat.HasProperty("_USE_SUBPIXEL_EDGE_RESOLVE")) mat.SetFloat("_USE_SUBPIXEL_EDGE_RESOLVE", useSER ? 1f : 0f);
            if (mat.HasProperty("_USE_TRANSPARENCY")) mat.SetFloat("_USE_TRANSPARENCY", (IsCurrentSceneTransparent() && useTransparency) ? 1f : 0f);
            if (mat.HasProperty("_TRANSPARENCY_K")) mat.SetInt("_TRANSPARENCY_K", transparencyK);
            if (mat.HasProperty("_SHOW_TRANS_1")) mat.SetFloat("_SHOW_TRANS_1", showTrans1 ? 1f : 0f);
            if (mat.HasProperty("_SHOW_TRANS_2")) mat.SetFloat("_SHOW_TRANS_2", showTrans2 ? 1f : 0f);
            if (mat.HasProperty("_SHOW_TRANS_3")) mat.SetFloat("_SHOW_TRANS_3", showTrans3 ? 1f : 0f);
        }

        public static int GetUnixTime()
        {
            return (int)(DateTime.UtcNow - new DateTime(1970, 1, 1)).TotalSeconds;
        }

        private bool IsPointerOverPanels(Vector2 screenPos)
        {
            float guiY = Screen.height - screenPos.y;
            Rect ctrlRect = new Rect(12, 12, 315, 290);
            if (ctrlRect.Contains(new Vector2(screenPos.x, guiY))) return true;
            if (hasInspectData || !string.IsNullOrEmpty(inspectError))
            {
                Rect insRect = new Rect(Screen.width - 432, 12, 420, Mathf.Min(640, Screen.height - 24));
                if (insRect.Contains(new Vector2(screenPos.x, guiY))) return true;
            }
            return false;
        }

        void Update()
        {
            if (mat == null) return;

            float currentSpeed = cameraMoveSpeed;
            if (Input.GetKey(KeyCode.LeftShift) || Input.GetKey(KeyCode.RightShift))
                currentSpeed *= 2.0f;

            bool cameraMoved = false;
            if (Input.GetKey(KeyCode.LeftArrow)) { mousePos.x += currentSpeed * Time.deltaTime; cameraMoved = true; }
            if (Input.GetKey(KeyCode.RightArrow)) { mousePos.x -= currentSpeed * Time.deltaTime; cameraMoved = true; }
            if (Input.GetKey(KeyCode.UpArrow)) { mousePos.y += currentSpeed * Time.deltaTime; cameraMoved = true; }
            if (Input.GetKey(KeyCode.DownArrow)) { mousePos.y -= currentSpeed * Time.deltaTime; cameraMoved = true; }

            if (cameraMoved)
            {
                mousePos.y = Mathf.Clamp(mousePos.y, -0.3f, 1.25f);
                mat.SetVector("_MousePos", mousePos);
            }

            if (Input.GetKeyDown(KeyCode.S))
            {
                string path = "screenshot-" + GetUnixTime() + ".png";
                ScreenCapture.CaptureScreenshot(path);
                Debug.Log("Saved screenshot " + path);
            }

            if (Input.GetKeyDown(KeyCode.R))
            {
                mousePos = new Vector4(1f, 0f, 0f, 0f);
                mat.SetVector("_MousePos", mousePos);
            }

            if (Input.GetKeyDown(KeyCode.Equals) || Input.GetKeyDown(KeyCode.KeypadPlus))
                cameraMoveSpeed = Mathf.Min(2.5f, cameraMoveSpeed + 0.1f);
            if (Input.GetKeyDown(KeyCode.Minus) || Input.GetKeyDown(KeyCode.KeypadMinus))
                cameraMoveSpeed = Mathf.Max(0.05f, cameraMoveSpeed - 0.1f);

            if (Input.GetKeyDown(KeyCode.C)) { useCTSS = !useCTSS; ApplyStateToMaterial(); ReInspectIfActive(); }
            if (Input.GetKeyDown(KeyCode.E)) { useSER = !useSER; ApplyStateToMaterial(); ReInspectIfActive(); }
            if (Input.GetKeyDown(KeyCode.T) && IsCurrentSceneTransparent()) { useTransparency = !useTransparency; ApplyStateToMaterial(); ReInspectIfActive(); }
            if (Input.GetKeyDown(KeyCode.I)) inspectMode = !inspectMode;
            if (Input.GetKeyDown(KeyCode.Escape)) { hasInspectData = false; inspectError = ""; inspectMode = false; }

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
                ApplyStateToMaterial();
                ReInspectIfActive();
            }

            bool ctrlHeld = Input.GetKey(KeyCode.LeftControl) || Input.GetKey(KeyCode.RightControl);
            bool rightClick = Input.GetMouseButtonDown(1);
            bool inspectLeftClick = Input.GetMouseButtonDown(0) && (inspectMode || ctrlHeld);

            if ((rightClick || inspectLeftClick) && !IsPointerOverPanels(Input.mousePosition))
            {
                InspectPixelAt(Mathf.RoundToInt(Input.mousePosition.x), Mathf.RoundToInt(Input.mousePosition.y));
            }
        }

        private void SwitchShader(string shaderName)
        {
            var s = Shader.Find(shaderName);
            if (s != null)
            {
                mat.shader = s;
                mat.SetVector("_MousePos", mousePos);
                SyncStateFromMaterial();
                ReInspectIfActive();
                Debug.Log("Cena trocada: " + shaderName);
            }
            else
            {
                Debug.LogWarning("Shader não encontrado: " + shaderName);
            }
        }

        private void ToggleLayer(int idx)
        {
            if (idx == 1) showTrans1 = !showTrans1;
            if (idx == 2) showTrans2 = !showTrans2;
            if (idx == 3) showTrans3 = !showTrans3;
            ApplyStateToMaterial();
            ReInspectIfActive();
        }

        private void ReInspectIfActive()
        {
            if (hasInspectData)
                InspectPixelAt(inspectedPixel.x, inspectedPixel.y);
        }

        private static uint DecodeU32(float lo16, float hi16)
        {
            uint lo = (uint)Mathf.Clamp(Mathf.RoundToInt(lo16), 0, 65535) & 0xFFFFu;
            uint hi = (uint)Mathf.Clamp(Mathf.RoundToInt(hi16), 0, 65535) & 0xFFFFu;
            return lo | (hi << 16);
        }

        private void EnsureInspectBuffers()
        {
            if (inspectRT == null)
            {
                inspectRT = new RenderTexture(32, 4, 0, RenderTextureFormat.ARGBFloat);
                inspectRT.filterMode = FilterMode.Point;
                inspectRT.wrapMode = TextureWrapMode.Clamp;
                inspectRT.Create();
            }
            if (inspectReadTex == null)
            {
                inspectReadTex = new Texture2D(32, 4, TextureFormat.RGBAFloat, false);
                inspectReadTex.filterMode = FilterMode.Point;
            }
        }

        private void CopyMatFloat(Material dst, Material src, string prop)
        {
            if (src.HasProperty(prop)) dst.SetFloat(prop, src.GetFloat(prop));
        }

        private void CopyMatInt(Material dst, Material src, string prop)
        {
            if (src.HasProperty(prop)) dst.SetInt(prop, src.GetInt(prop));
        }

        private void SyncInspectMaterial(Material dst, Material src)
        {
            if (src.HasProperty("_MousePos")) dst.SetVector("_MousePos", src.GetVector("_MousePos"));
            CopyMatInt(dst, src, "_AA_FACTOR");
            CopyMatInt(dst, src, "_MAX_RAYMARCH_STEPS");
            CopyMatFloat(dst, src, "_CAMERA_STATIC");
            CopyMatFloat(dst, src, "_CAMERA_SPEED");
            CopyMatFloat(dst, src, "_CAMERA_SPIN");
            CopyMatFloat(dst, src, "_USE_CTSS");
            CopyMatFloat(dst, src, "_USE_SUBPIXEL_EDGE_RESOLVE");
            CopyMatFloat(dst, src, "_SUBPIXEL_EDGE_RESOLVE_TWO_PLANE_INTERSECTION");
            CopyMatFloat(dst, src, "_SUBPIXEL_EDGE_RESOLVE_CONE_MULT");
            CopyMatFloat(dst, src, "_SUBPIXEL_EDGE_RESOLVE_CONE_MULT_COS");
            CopyMatFloat(dst, src, "_SUBPIXEL_EDGE_RESOLVE_COSSIM_THRESHOLD_MAX");
            CopyMatFloat(dst, src, "_SUBPIXEL_EDGE_RESOLVE_COSSIM_THRESHOLD_MIN");
            CopyMatFloat(dst, src, "_SUBPIXEL_EDGE_RESOLVE_CURVATURE_THRESHOLD");
            CopyMatFloat(dst, src, "_USE_TRANSPARENCY");
            CopyMatInt(dst, src, "_TRANSPARENCY_K");
            CopyMatFloat(dst, src, "_TRANSPARENT_ALPHA_1");
            CopyMatFloat(dst, src, "_TRANSPARENT_ALPHA_2");
            CopyMatFloat(dst, src, "_TRANSPARENT_ALPHA_3");
            CopyMatFloat(dst, src, "_SHOW_TRANS_1");
            CopyMatFloat(dst, src, "_SHOW_TRANS_2");
            CopyMatFloat(dst, src, "_SHOW_TRANS_3");
        }

        private void InspectPixelAt(int px, int py)
        {
            if (mat == null) return;

            string inspectShaderName = "Hidden/CTSSInspect/" + CurrentSceneShortName();
            Shader inspectShader = Shader.Find(inspectShaderName);
            if (inspectShader == null)
            {
                inspectError = $"Shader de inspeção não encontrado: {inspectShaderName}";
                hasInspectData = false;
                return;
            }

            if (inspectMat == null)
                inspectMat = new Material(inspectShader);
            else if (inspectMat.shader != inspectShader)
                inspectMat.shader = inspectShader;

            px = Mathf.Clamp(px, 0, Mathf.Max(0, Screen.width - 1));
            py = Mathf.Clamp(py, 0, Mathf.Max(0, Screen.height - 1));
            inspectedPixel = new Vector2Int(px, py);

            EnsureInspectBuffers();
            SyncInspectMaterial(inspectMat, mat);

            inspectMat.SetVector("_INSPECT_PIXEL", new Vector4(px + 0.5f, py + 0.5f, 0f, 0f));
            inspectMat.SetVector("_INSPECT_SCREEN", new Vector4(Screen.width, Screen.height, 0f, 0f));

            RenderTexture prev = RenderTexture.active;
            Graphics.Blit(Texture2D.whiteTexture, inspectRT, inspectMat, 0);
            RenderTexture.active = inspectRT;
            inspectReadTex.ReadPixels(new Rect(0, 0, 32, 4), 0, 0, false);
            inspectReadTex.Apply(false, false);
            RenderTexture.active = prev;

            bool flipY = Mathf.RoundToInt(inspectReadTex.GetPixel(18, 2).r) != 1234
                      && Mathf.RoundToInt(inspectReadTex.GetPixel(18, 1).r) == 1234;
            int Row(int sy) => flipY ? (3 - sy) : sy;

            if (Mathf.RoundToInt(inspectReadTex.GetPixel(18, Row(2)).r) != 1234)
            {
                inspectError = "Falha na leitura do buffer CTSSInspect.";
                hasInspectData = false;
                return;
            }

            inspectError = "";
            Color c16_2 = inspectReadTex.GetPixel(16, Row(2));
            Color c16_3 = inspectReadTex.GetPixel(16, Row(3));
            Color c17_2 = inspectReadTex.GetPixel(17, Row(2));

            insNumSamples = Mathf.Clamp(Mathf.RoundToInt(c16_2.r), 0, 16);
            insActiveK = Mathf.RoundToInt(c16_2.g);
            insNumSteps = Mathf.RoundToInt(c16_2.b);
            insFinalT = c16_2.a;
            insBgWeight = c16_3.r;
            insFinalCol = new Color(Mathf.Clamp01(c16_3.g), Mathf.Clamp01(c16_3.b), Mathf.Clamp01(c16_3.a), 1f);
            insHasFullHit = c17_2.r > 0.5f;
            insHasSecondaryEdge = c17_2.g > 0.5f;
            insUnionMask = DecodeU32(c17_2.b, c17_2.a);

            insSamples.Clear();
            for (int i = 0; i < insNumSamples; i++)
            {
                Color c0 = inspectReadTex.GetPixel(i, Row(0));
                Color c1 = inspectReadTex.GetPixel(i, Row(1));
                Color c2 = inspectReadTex.GetPixel(i, Row(2));
                Color c3 = inspectReadTex.GetPixel(i, Row(3));
                Color ce0 = inspectReadTex.GetPixel(16 + i, Row(0));
                Color ce1 = inspectReadTex.GetPixel(16 + i, Row(1));

                insSamples.Add(new InspectSample
                {
                    id = c0.r,
                    tIn = c0.g,
                    tS = c0.b,
                    tOut = c0.a,
                    occlusion = c1.r,
                    weight = c1.g,
                    alpha = c1.b,
                    nor2d = new Vector2(c1.a, c2.r),
                    visMask = DecodeU32(c2.g, c2.b),
                    visPopcnt = Mathf.RoundToInt(c2.a),
                    shadedCol = new Color(Mathf.Clamp01(c3.r), Mathf.Clamp01(c3.g), Mathf.Clamp01(c3.b), 1f),
                    claimedPopcnt = Mathf.RoundToInt(c3.a),
                    claimedBits = DecodeU32(ce0.r, ce0.g),
                    nor = new Vector3(ce0.b, ce0.a, ce1.r),
                    claimedSlots = Mathf.RoundToInt(ce1.g)
                });
            }

            if (selectedSampleIdx >= insNumSamples)
                selectedSampleIdx = -1;
            hasInspectData = true;
        }

        private Texture2D GetSolidTex()
        {
            if (solidTex == null)
            {
                solidTex = new Texture2D(1, 1, TextureFormat.RGBA32, false);
                solidTex.SetPixel(0, 0, Color.white);
                solidTex.Apply();
            }
            return solidTex;
        }

        private void DrawRectColor(Rect r, Color col)
        {
            Color prev = GUI.color;
            GUI.color = col;
            GUI.DrawTexture(r, GetSolidTex());
            GUI.color = prev;
        }

        private static string MaterialName(float id)
        {
            int iid = Mathf.RoundToInt(id);
            if (iid == 101) return "Glass Cyan (101)";
            if (iid == 102) return "Glass Amber (102)";
            if (iid == 103) return "Glass Magenta (103)";
            if (iid == 104) return "Glass Layer (104)";
            if (iid < 0) return $"Sky ({id:F1})";
            return $"Mat {id:F1}";
        }

        private void DrawMaskGrid(Rect originRect, int cellSize, uint maskOverride, bool perSampleColors)
        {
            // Bit layout matching visibility_masks.cginc:
            // row 0 (cols 1..4): bits 31..28, row 1 (0..5): 27..22, ..., row 5 (1..4): 3..0
            int bitIdx = 31;
            for (int r = 0; r < 6; r++)
            {
                for (int c = 0; c < 6; c++)
                {
                    bool corner = (r == 0 || r == 5) && (c == 0 || c == 5);
                    if (corner) continue;

                    uint bit = 1u << bitIdx;
                    Rect cell = new Rect(originRect.x + c * (cellSize + 2), originRect.y + r * (cellSize + 2), cellSize, cellSize);

                    Color cellCol = new Color(0.16f, 0.16f, 0.19f, 1f);
                    string label = "";

                    if (perSampleColors)
                    {
                        for (int s = 0; s < insSamples.Count; s++)
                        {
                            if ((insSamples[s].claimedBits & bit) != 0)
                            {
                                cellCol = SamplePalette[s % SamplePalette.Length];
                                label = s.ToString();
                                break;
                            }
                        }
                    }
                    else if ((maskOverride & bit) != 0)
                    {
                        cellCol = (selectedSampleIdx >= 0)
                            ? SamplePalette[selectedSampleIdx % SamplePalette.Length]
                            : new Color(0.3f, 0.85f, 1f, 1f);
                        label = bitIdx.ToString();
                    }

                    DrawRectColor(cell, cellCol);
                    if (!string.IsNullOrEmpty(label))
                    {
                        var style = new GUIStyle(GUI.skin.label)
                        {
                            alignment = TextAnchor.MiddleCenter,
                            fontSize = 9,
                            normal = { textColor = Color.black }
                        };
                        GUI.Label(cell, label, style);
                    }
                    bitIdx--;
                }
            }
        }

        void OnGUI()
        {
            if (hasInspectData)
            {
                float gx = inspectedPixel.x;
                float gy = Screen.height - inspectedPixel.y;
                DrawRectColor(new Rect(gx - 8, gy - 1, 17, 2), Color.yellow);
                DrawRectColor(new Rect(gx - 1, gy - 8, 2, 17), Color.yellow);
            }

            GUILayout.BeginArea(new Rect(12, 12, 315, 290), GUI.skin.box);
            GUILayout.Label($"<b>CTSS Controller</b> ({CurrentSceneShortName()})");

            GUILayout.BeginHorizontal();
            if (GUILayout.Button($"CTSS: {(useCTSS ? "ON" : "OFF")} [C]")) { useCTSS = !useCTSS; ApplyStateToMaterial(); ReInspectIfActive(); }
            if (GUILayout.Button($"SER: {(useSER ? "ON" : "OFF")} [E]")) { useSER = !useSER; ApplyStateToMaterial(); ReInspectIfActive(); }
            if (IsCurrentSceneTransparent())
            {
                if (GUILayout.Button($"Transp: {(useTransparency ? "ON" : "OFF")} [T]")) { useTransparency = !useTransparency; ApplyStateToMaterial(); ReInspectIfActive(); }
            }
            GUILayout.EndHorizontal();

            if (IsCurrentSceneTransparent())
            {
                GUILayout.BeginHorizontal();
                GUILayout.Label($"<b>Camadas (Cena 6):</b>");
                if (GUILayout.Button($"L1:{(showTrans1 ? "ON" : "OFF")} [J]", GUILayout.Width(68))) ToggleLayer(1);
                if (GUILayout.Button($"L2:{(showTrans2 ? "ON" : "OFF")} [K]", GUILayout.Width(68))) ToggleLayer(2);
                if (GUILayout.Button($"L3:{(showTrans3 ? "ON" : "OFF")} [L]", GUILayout.Width(68))) ToggleLayer(3);
                GUILayout.EndHorizontal();
            }

            GUILayout.Label("<b>Cenas (1..7):</b>");
            GUILayout.BeginHorizontal();
            if (GUILayout.Button("Prim(1)")) SwitchShader("Unlit/primitives");
            if (GUILayout.Button("Base(2)")) SwitchShader("Unlit/transparency");
            if (GUILayout.Button("Sponza(3)")) SwitchShader("Unlit/sponza");
            if (GUILayout.Button("Grid(4)")) SwitchShader("Unlit/grid_box");
            GUILayout.EndHorizontal();
            GUILayout.BeginHorizontal();
            if (GUILayout.Button("2Lay(5)")) SwitchShader("Unlit/transparency_layers");
            if (GUILayout.Button("3Row(6)")) SwitchShader("Unlit/transparency_row");
            if (GUILayout.Button("9Lay(7)")) SwitchShader("Unlit/transparency_9layers");
            GUILayout.EndHorizontal();

            GUILayout.BeginHorizontal();
            GUILayout.Label($"Cam Speed: {cameraMoveSpeed:F2}", GUILayout.Width(110));
            if (GUILayout.Button("-", GUILayout.Width(26))) cameraMoveSpeed = Mathf.Max(0.05f, cameraMoveSpeed - 0.1f);
            if (GUILayout.Button("+", GUILayout.Width(26))) cameraMoveSpeed = Mathf.Min(2.5f, cameraMoveSpeed + 0.1f);
            if (GUILayout.Button("Reset [R]", GUILayout.Width(72))) { mousePos = new Vector4(1f, 0f, 0f, 0f); mat.SetVector("_MousePos", mousePos); }
            GUILayout.EndHorizontal();
            cameraMoveSpeed = GUILayout.HorizontalSlider(cameraMoveSpeed, 0.05f, 2.5f);

            GUILayout.Space(4);
            GUILayout.BeginHorizontal();
            if (GUILayout.Button(inspectMode ? "<b>Inspect: ON [I] (Click)</b>" : "Inspect Mode [I] (or Right-Click)"))
                inspectMode = !inspectMode;
            if (GUILayout.Button("Shot [S]", GUILayout.Width(64)))
                ScreenCapture.CaptureScreenshot("screenshot-" + GetUnixTime() + ".png");
            GUILayout.EndHorizontal();
            GUILayout.EndArea();

            if (!hasInspectData && string.IsNullOrEmpty(inspectError)) return;

            float panelH = Mathf.Min(640, Screen.height - 24);
            GUILayout.BeginArea(new Rect(Screen.width - 432, 12, 420, panelH), GUI.skin.box);
            GUILayout.BeginHorizontal();
            GUILayout.Label($"<b>Pixel Inspector</b> ({inspectedPixel.x}, {inspectedPixel.y})");
            if (GUILayout.Button("<X", GUILayout.Width(28))) InspectPixelAt(inspectedPixel.x - 1, inspectedPixel.y);
            if (GUILayout.Button("X>", GUILayout.Width(28))) InspectPixelAt(inspectedPixel.x + 1, inspectedPixel.y);
            if (GUILayout.Button("vY", GUILayout.Width(28))) InspectPixelAt(inspectedPixel.x, inspectedPixel.y - 1);
            if (GUILayout.Button("^Y", GUILayout.Width(28))) InspectPixelAt(inspectedPixel.x, inspectedPixel.y + 1);
            if (GUILayout.Button("Close", GUILayout.Width(50))) { hasInspectData = false; inspectError = ""; }
            GUILayout.EndHorizontal();

            if (!string.IsNullOrEmpty(inspectError))
            {
                GUILayout.Label($"<color=red>{inspectError}</color>");
                GUILayout.EndArea();
                return;
            }

            GUILayout.BeginHorizontal();
            DrawRectColor(GUILayoutUtility.GetRect(18, 18, GUILayout.Width(18), GUILayout.Height(18)), insFinalCol);
            GUILayout.Label($"Samples: <b>{insNumSamples}</b> | K: <b>{insActiveK}</b> | Steps: {insNumSteps} | bgW: {insBgWeight:F3} | Hit:{(insHasFullHit ? "Y" : "N")} SER:{(insHasSecondaryEdge ? "Y" : "N")}");
            GUILayout.EndHorizontal();

            // Visual 6x6 minus corners (32-bit) mask grid + header
            GUILayout.BeginHorizontal();
            GUILayout.BeginVertical(GUILayout.Width(135));
            GUILayout.Label(selectedSampleIdx >= 0 ? $"S{selectedSampleIdx} raw visMask:" : "Cone Claimed Bits:");
            Rect gridRect = GUILayoutUtility.GetRect(132, 132, GUILayout.Width(132), GUILayout.Height(132));
            if (selectedSampleIdx >= 0 && selectedSampleIdx < insSamples.Count)
                DrawMaskGrid(gridRect, 20, insSamples[selectedSampleIdx].visMask, false);
            else
                DrawMaskGrid(gridRect, 20, insUnionMask, true);
            GUILayout.EndVertical();

            GUILayout.BeginVertical();
            if (GUILayout.Button(selectedSampleIdx < 0 ? "<b>[Showing Claimed Map]</b>" : "Show Combined Claimed Map"))
                selectedSampleIdx = -1;
            if (selectedSampleIdx >= 0 && selectedSampleIdx < insSamples.Count)
            {
                var s = insSamples[selectedSampleIdx];
                GUILayout.Label($"Selected <b>S{selectedSampleIdx}</b>: {MaterialName(s.id)}");
                GUILayout.Label($"t: in={s.tIn:F3} s={s.tS:F3} out={s.tOut:F3}");
                GUILayout.Label($"occ={s.occlusion:F3} w={s.weight:F3} a={s.alpha:F2} slots={s.claimedSlots}");
                GUILayout.Label($"vis=0x{s.visMask:X8} ({s.visPopcnt}/32)");
                GUILayout.Label($"clm=0x{s.claimedBits:X8} ({s.claimedPopcnt}/32)");
                GUILayout.Label($"n2d=({s.nor2d.x:F2},{s.nor2d.y:F2})");
            }
            else
            {
                GUILayout.Label($"Union Mask: 0x{insUnionMask:X8}");
                GUILayout.Label($"Final T: {insFinalT:F3}");
                GUILayout.Label("Click any sample row below\nto inspect its 32-bit raw mask.");
            }
            GUILayout.EndVertical();
            GUILayout.EndHorizontal();

            inspectorScroll = GUILayout.BeginScrollView(inspectorScroll, GUILayout.Height(Mathf.Max(140, panelH - 220)));
            for (int i = 0; i < insSamples.Count; i++)
            {
                var s = insSamples[i];
                GUILayout.BeginHorizontal(GUI.skin.box);
                DrawRectColor(GUILayoutUtility.GetRect(10, 32, GUILayout.Width(10), GUILayout.Height(32)), SamplePalette[i % SamplePalette.Length]);
                DrawRectColor(GUILayoutUtility.GetRect(14, 32, GUILayout.Width(14), GUILayout.Height(32)), s.shadedCol);
                if (GUILayout.Button(
                    $"<b>S{i}</b> {MaterialName(s.id)} | a={s.alpha:F2} occ={s.occlusion:F2} <b>w={s.weight:F3}</b>\n" +
                    $"t={s.tS:F2} [{s.tIn:F2}..{s.tOut:F2}] clm={s.claimedPopcnt}/32 ({s.claimedSlots}sl) vis={s.visPopcnt}/32",
                    GUI.skin.label))
                {
                    selectedSampleIdx = (selectedSampleIdx == i) ? -1 : i;
                }
                GUILayout.EndHorizontal();
            }
            GUILayout.EndScrollView();
            GUILayout.EndArea();
        }
    }
}
