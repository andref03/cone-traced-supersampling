using System.Collections.Generic;
using System.Globalization;
using System.Text;
using UnityEngine;

namespace shaders
{
    /// <summary>
    /// Zero-overhead right-click Pixel Inspector for CTSS + K-Bitmasks Transparency.
    /// Captures per-sample K-bitmask slice ownership on demand via Hidden/CTSSInspect/*
    /// and visualizes the K x 32 occupancy matrix colored by each object's color.
    /// </summary>
    public class CTSSPixelInspector : MonoBehaviour
    {
        private struct SampleInfo
        {
            public float id;
            public float tS;
            public float occlusion;
            public float weight;
            public float alpha;
            public uint visMask;
            public int visPopcnt;
            public int claimedSlotBits;
            public int claimedUniqueBits;
            public Color shadedColor;
            public Vector3 normal;
            public uint[] sliceMasks; // length 16: bitmask claimed by this sample in slice k
        }

        private Controller controller;
        private Material inspectMat;
        private RenderTexture inspectRT;
        private Texture2D readTex;
        private Texture2D whiteTex;

        private bool hasData = false;
        private string errorMsg = "";
        private Vector2Int inspectedPixel;
        private int selectedSample = -1;
        private bool useRealShadedColor = true;
        private Vector2 listScroll = Vector2.zero;
        private Rect panelRect;

        private int insNumSamples;
        private int insActiveK;
        private int insNumSteps;
        private int insTotalOccupied;
        private float insBgWeight;
        private float insFinalT;
        private bool insHasFullHit;
        private bool insHasSecondaryEdge;
        private Color insFinalColor;
        private readonly List<SampleInfo> samples = new List<SampleInfo>(16);

        private GUIStyle cellStyle;
        private GUIStyle tinyHeaderStyle;
        private GUIStyle richLabelStyle;

        public bool IsOpen => hasData || !string.IsNullOrEmpty(errorMsg);

        public void Bind(Controller owner) => controller = owner;

        void OnDestroy()
        {
            if (inspectMat != null) Destroy(inspectMat);
            if (inspectRT != null) { inspectRT.Release(); Destroy(inspectRT); }
            if (readTex != null) Destroy(readTex);
            if (whiteTex != null) Destroy(whiteTex);
        }

        public bool IsPointerOverPanel(Vector2 screenPos)
        {
            if (!IsOpen) return false;
            float guiY = Screen.height - screenPos.y;
            return panelRect.Contains(new Vector2(screenPos.x, guiY));
        }

        public void Close()
        {
            hasData = false;
            errorMsg = "";
            selectedSample = -1;
        }

        public void ReInspectIfOpen()
        {
            if (hasData)
                InspectPixel(inspectedPixel.x, inspectedPixel.y, logToConsole: false);
        }

        private void EnsureBuffers()
        {
            if (inspectRT == null)
            {
                inspectRT = new RenderTexture(32, 20, 0, RenderTextureFormat.ARGBFloat);
                inspectRT.filterMode = FilterMode.Point;
                inspectRT.wrapMode = TextureWrapMode.Clamp;
                inspectRT.Create();
            }
            if (readTex == null)
            {
                readTex = new Texture2D(32, 20, TextureFormat.RGBAFloat, false);
                readTex.filterMode = FilterMode.Point;
            }
            if (whiteTex == null)
            {
                whiteTex = new Texture2D(1, 1, TextureFormat.RGBA32, false);
                whiteTex.SetPixel(0, 0, Color.white);
                whiteTex.Apply();
            }
        }

        private static uint DecodeU32(float lo16, float hi16)
        {
            uint lo = (uint)Mathf.Clamp(Mathf.RoundToInt(lo16), 0, 65535) & 0xFFFFu;
            uint hi = (uint)Mathf.Clamp(Mathf.RoundToInt(hi16), 0, 65535) & 0xFFFFu;
            return lo | (hi << 16);
        }

        private static int PopCount32(uint x)
        {
            x = x - ((x >> 1) & 0x55555555u);
            x = (x & 0x33333333u) + ((x >> 2) & 0x33333333u);
            x = (x + (x >> 4)) & 0x0F0F0F0Fu;
            return (int)((x * 0x01010101u) >> 24);
        }

        private static void CopyFloat(Material dst, Material src, string prop)
        {
            if (src.HasProperty(prop)) dst.SetFloat(prop, src.GetFloat(prop));
        }

        private static void CopyInt(Material dst, Material src, string prop)
        {
            if (src.HasProperty(prop)) dst.SetInt(prop, src.GetInt(prop));
        }

        private void SyncInspectMaterial(Material dst, Material src)
        {
            Controller.SetModeKeyword(dst, controller.CurrentModeKeyword);
            if (src.HasProperty("_MousePos")) dst.SetVector("_MousePos", src.GetVector("_MousePos"));
            CopyFloat(dst, src, "_MAX_RAYMARCH_STEPS");
            CopyFloat(dst, src, "_CAMERA_STATIC");
            CopyFloat(dst, src, "_CAMERA_SPEED");
            CopyFloat(dst, src, "_CAMERA_SPIN");
            CopyInt(dst, src, "_TRANSPARENCY_K");
            CopyInt(dst, src, "_TRANSPARENCY_K_MAX");
            CopyFloat(dst, src, "_TRANSPARENT_ALPHA_1");
            CopyFloat(dst, src, "_TRANSPARENT_ALPHA_2");
            CopyFloat(dst, src, "_TRANSPARENT_ALPHA_3");
            CopyFloat(dst, src, "_SHOW_TRANS_1");
            CopyFloat(dst, src, "_SHOW_TRANS_2");
            CopyFloat(dst, src, "_SHOW_TRANS_3");
            CopyFloat(dst, src, "_SUBPIXEL_EDGE_RESOLVE_CONE_MULT");
            CopyFloat(dst, src, "_SUBPIXEL_EDGE_RESOLVE_CONE_MULT_COS");
            CopyFloat(dst, src, "_SUBPIXEL_EDGE_RESOLVE_COSSIM_THRESHOLD_MAX");
            CopyFloat(dst, src, "_SUBPIXEL_EDGE_RESOLVE_COSSIM_THRESHOLD_MIN");
            CopyFloat(dst, src, "_SUBPIXEL_EDGE_RESOLVE_CURVATURE_THRESHOLD");
            CopyFloat(dst, src, "_SUBPIXEL_EDGE_RESOLVE_TWO_PLANE_INTERSECTION");
        }

        public void InspectPixel(int px, int py, bool logToConsole = true)
        {
            if (controller == null || controller.ActiveMaterial == null) return;

            string sceneShort = controller.ActiveSceneShortName;
            Shader inspectShader = Shader.Find("Hidden/CTSSInspect/" + sceneShort);
            if (inspectShader == null)
                inspectShader = Resources.Load<Shader>("CTSSInspect/" + sceneShort);

            if (inspectShader == null)
            {
                errorMsg = $"Shader de inspeção não encontrado: Hidden/CTSSInspect/{sceneShort}";
                hasData = false;
                return;
            }

            if (inspectMat == null)
                inspectMat = new Material(inspectShader);
            else if (inspectMat.shader != inspectShader)
                inspectMat.shader = inspectShader;

            px = Mathf.Clamp(px, 0, Mathf.Max(0, Screen.width - 1));
            py = Mathf.Clamp(py, 0, Mathf.Max(0, Screen.height - 1));
            inspectedPixel = new Vector2Int(px, py);

            EnsureBuffers();
            SyncInspectMaterial(inspectMat, controller.ActiveMaterial);

            inspectMat.SetVector("_INSPECT_PIXEL", new Vector4(px + 0.5f, py + 0.5f, 0f, 0f));
            inspectMat.SetVector("_INSPECT_SCREEN", new Vector4(Screen.width, Screen.height, 0f, 0f));

            RenderTexture prev = RenderTexture.active;
            Graphics.Blit(Texture2D.whiteTexture, inspectRT, inspectMat, 0);
            RenderTexture.active = inspectRT;
            readTex.ReadPixels(new Rect(0, 0, 32, 20), 0, 0, false);
            readTex.Apply(false, false);
            RenderTexture.active = prev;

            // Detect OpenGL vs DirectX Y-flip using sentinel 1234 at (16, 18)
            bool flipY = Mathf.RoundToInt(readTex.GetPixel(16, 18).r) != 1234
                      && Mathf.RoundToInt(readTex.GetPixel(16, 1).r) == 1234;
            int Row(int sy) => flipY ? (19 - sy) : sy;

            if (Mathf.RoundToInt(readTex.GetPixel(16, Row(18)).r) != 1234)
            {
                errorMsg = "Falha ao ler buffer de inspeção (sentinela inválida).";
                hasData = false;
                return;
            }

            errorMsg = "";
            Color h16 = readTex.GetPixel(16, Row(16));
            Color h17 = readTex.GetPixel(16, Row(17));
            Color h18 = readTex.GetPixel(16, Row(18));

            insNumSamples = Mathf.Clamp(Mathf.RoundToInt(h16.r), 0, 16);
            insActiveK = Mathf.Clamp(Mathf.RoundToInt(h16.g), 1, 16);
            insNumSteps = Mathf.RoundToInt(h16.b);
            insBgWeight = h16.a;
            insFinalColor = new Color(Mathf.Clamp01(h17.r), Mathf.Clamp01(h17.g), Mathf.Clamp01(h17.b), 1f);
            insHasFullHit = h17.a > 0.5f;
            insHasSecondaryEdge = h18.g > 0.5f;
            insTotalOccupied = Mathf.RoundToInt(h18.b);
            insFinalT = h18.a;

            samples.Clear();
            for (int i = 0; i < insNumSamples; i++)
            {
                Color c16 = readTex.GetPixel(i, Row(16));
                Color c17 = readTex.GetPixel(i, Row(17));
                Color c18 = readTex.GetPixel(i, Row(18));
                Color c19 = readTex.GetPixel(i, Row(19));

                uint[] slices = new uint[16];
                for (int k = 0; k < insActiveK; k++)
                {
                    Color cs = readTex.GetPixel(i, Row(k));
                    slices[k] = DecodeU32(cs.r, cs.g);
                }

                samples.Add(new SampleInfo
                {
                    id = c16.r,
                    tS = c16.g,
                    occlusion = c16.b,
                    weight = c16.a,
                    alpha = c17.r,
                    visMask = DecodeU32(c17.g, c17.b),
                    visPopcnt = Mathf.RoundToInt(c17.a),
                    shadedColor = new Color(Mathf.Clamp01(c18.r), Mathf.Clamp01(c18.g), Mathf.Clamp01(c18.b), 1f),
                    claimedSlotBits = Mathf.RoundToInt(c18.a),
                    normal = new Vector3(c19.r, c19.g, c19.b),
                    claimedUniqueBits = Mathf.RoundToInt(c19.a),
                    sliceMasks = slices
                });
            }

            if (selectedSample >= insNumSamples)
                selectedSample = -1;
            hasData = true;

            if (logToConsole)
                LogAsciiMatrix(sceneShort);
        }

        private int FindOwner(int k, uint bit)
        {
            for (int s = 0; s < samples.Count; s++)
            {
                if ((samples[s].sliceMasks[k] & bit) != 0u)
                    return s;
            }
            return -1;
        }

        private static string SampleChar(int idx)
        {
            return (idx < 10) ? idx.ToString(CultureInfo.InvariantCulture) : ((char)('A' + (idx - 10))).ToString();
        }

        private static string ObjectName(float id, bool isTransparentScene)
        {
            int iid = Mathf.RoundToInt(id);
            if (iid < 0) return "Céu / Fundo";
            if (iid == 0) return "Piso Xadrez (0)";
            if (isTransparentScene)
            {
                switch (iid)
                {
                    case 15:  return "Esfera Vermelha (15)";
                    case 25:  return "Toro Dourado (25)";
                    case 35:  return "Pilar Azul (35)";
                    case 101: return "Vidro Ciano (101)";
                    case 102: return "Vidro Âmbar (102)";
                    case 103: return "Vidro Magenta (103)";
                    case 104: return "Vidro Esmeralda (104)";
                    case 105: return "Vidro Violeta (105)";
                    case 106: return "Vidro Coral (106)";
                    case 107: return "Vidro Azul (107)";
                    case 108: return "Vidro Lima (108)";
                    case 109: return "Vidro Ouro (109)";
                }
            }
            return $"Objeto ID {id:F1}";
        }

        private static Color ObjectBaseColor(float id, int sampleIdx, bool isTransparentScene)
        {
            int iid = Mathf.RoundToInt(id);
            if (iid == 0) return new Color(0.55f, 0.55f, 0.58f);
            if (isTransparentScene)
            {
                switch (iid)
                {
                    case 15:  return new Color(0.95f, 0.22f, 0.22f);
                    case 25:  return new Color(0.95f, 0.75f, 0.15f);
                    case 35:  return new Color(0.22f, 0.48f, 0.96f);
                    case 101: return new Color(0.18f, 0.82f, 0.95f);
                    case 102: return new Color(0.95f, 0.55f, 0.18f);
                    case 103: return new Color(0.95f, 0.25f, 0.75f);
                    case 104: return new Color(0.22f, 0.90f, 0.45f);
                    case 105: return new Color(0.62f, 0.34f, 0.95f);
                    case 106: return new Color(0.98f, 0.42f, 0.36f);
                    case 107: return new Color(0.26f, 0.62f, 0.98f);
                    case 108: return new Color(0.66f, 0.94f, 0.25f);
                    case 109: return new Color(0.98f, 0.80f, 0.25f);
                }
            }
            float r = 0.45f + 0.45f * Mathf.Sin(id * 2.0f + 0.0f);
            float g = 0.45f + 0.45f * Mathf.Sin(id * 2.0f + 1.0f);
            float b = 0.45f + 0.45f * Mathf.Sin(id * 2.0f + 2.0f);
            return new Color(r, g, b);
        }

        private Color SampleDisplayColor(int sIdx)
        {
            var s = samples[sIdx];
            if (useRealShadedColor) return s.shadedColor;
            return ObjectBaseColor(s.id, sIdx, controller != null && controller.IsTransparentScene);
        }

        private static Color ContrastTextColor(Color bg)
        {
            float lum = 0.299f * bg.r + 0.587f * bg.g + 0.114f * bg.b;
            return lum > 0.52f ? Color.black : Color.white;
        }

        private void DrawSolidRect(Rect r, Color c)
        {
            Color prev = GUI.color;
            GUI.color = c;
            GUI.DrawTexture(r, whiteTex);
            GUI.color = prev;
        }

        private void EnsureStyles()
        {
            if (cellStyle == null)
            {
                cellStyle = new GUIStyle(GUI.skin.label)
                {
                    alignment = TextAnchor.MiddleCenter,
                    fontSize = 9,
                    fontStyle = FontStyle.Bold,
                    padding = new RectOffset(0, 0, 0, 0),
                    margin = new RectOffset(0, 0, 0, 0)
                };
            }
            if (tinyHeaderStyle == null)
            {
                tinyHeaderStyle = new GUIStyle(GUI.skin.label)
                {
                    alignment = TextAnchor.MiddleCenter,
                    fontSize = 8,
                    padding = new RectOffset(0, 0, 0, 0),
                    margin = new RectOffset(0, 0, 0, 0),
                    normal = { textColor = new Color(0.75f, 0.78f, 0.85f) }
                };
            }
            if (richLabelStyle == null)
            {
                richLabelStyle = new GUIStyle(GUI.skin.label) { richText = true, fontSize = 11 };
            }
        }

        private void LogAsciiMatrix(string sceneShort)
        {
            int totalSlots = insActiveK * 32;
            var sb = new StringBuilder();
            sb.AppendLine($"[CTSS Pixel Inspector] ({inspectedPixel.x}, {inspectedPixel.y}) | Scene={sceneShort} | Mode={controller.CurrentModeKeyword}");
            sb.AppendLine($"Samples={insNumSamples} | K={insActiveK} ({totalSlots} slots) | Occupied={insTotalOccupied}/{totalSlots} | bgW={insBgWeight:F3} | Steps={insNumSteps}");
            sb.AppendLine("      33222222222211111111110000000000");
            sb.AppendLine("      10987654321098765432109876543210  occ");
            for (int k = 0; k < insActiveK; k++)
            {
                uint rowMask = 0u;
                sb.Append($"  k{k:D2} ");
                for (int b = 31; b >= 0; b--)
                {
                    uint bit = 1u << b;
                    int owner = FindOwner(k, bit);
                    if (owner >= 0) { rowMask |= bit; sb.Append(SampleChar(owner)); }
                    else sb.Append('.');
                }
                sb.AppendLine($"  {PopCount32(rowMask),2}/32");
            }
            bool isTrans = controller != null && controller.IsTransparentScene;
            for (int i = 0; i < samples.Count; i++)
            {
                var s = samples[i];
                sb.AppendLine($"  S{SampleChar(i)} {ObjectName(s.id, isTrans),-22} | a={s.alpha:F2} | w={s.weight * 100f,5:F1}% | slots={s.claimedSlotBits,3}/{totalSlots} | cone={s.visPopcnt,2}/32 | t={s.tS:F3}");
            }
            Debug.Log(sb.ToString());
        }

        private void DrawConeGrid6x6(Rect origin, int cellPx, uint mask, Color fillCol)
        {
            int bitIdx = 31;
            for (int r = 0; r < 6; r++)
            {
                for (int c = 0; c < 6; c++)
                {
                    bool corner = (r == 0 || r == 5) && (c == 0 || c == 5);
                    if (corner) continue;
                    Rect cell = new Rect(origin.x + c * (cellPx + 1), origin.y + r * (cellPx + 1), cellPx, cellPx);
                    bool set = (mask & (1u << bitIdx)) != 0u;
                    DrawSolidRect(cell, set ? fillCol : new Color(0.15f, 0.16f, 0.20f, 1f));
                    if (set)
                    {
                        cellStyle.normal.textColor = ContrastTextColor(fillCol);
                        GUI.Label(cell, bitIdx.ToString(), cellStyle);
                    }
                    bitIdx--;
                }
            }
        }

        void OnGUI()
        {
            if (!IsOpen) return;
            EnsureStyles();

            // Yellow crosshair on clicked pixel
            if (hasData)
            {
                float gx = inspectedPixel.x;
                float gy = Screen.height - inspectedPixel.y;
                DrawSolidRect(new Rect(gx - 9, gy - 1, 19, 2), Color.yellow);
                DrawSolidRect(new Rect(gx - 1, gy - 9, 2, 19), Color.yellow);
            }

            float panelW = Mathf.Min(590f, Screen.width - 24f);
            float panelH = Mathf.Min(Mathf.Max(420f, 240f + insActiveK * 17f + samples.Count * 36f), Screen.height - 24f);
            panelRect = new Rect(Screen.width - panelW - 12f, 12f, panelW, panelH);

            DrawSolidRect(panelRect, new Color(0.08f, 0.09f, 0.12f, 0.94f));
            GUILayout.BeginArea(panelRect, GUI.skin.box);

            // Header bar
            GUILayout.BeginHorizontal();
            GUILayout.Label($"<b>K-Bitmask Inspector</b> ({inspectedPixel.x}, {inspectedPixel.y})", richLabelStyle);
            if (GUILayout.Button("<X", GUILayout.Width(28))) InspectPixel(inspectedPixel.x - 1, inspectedPixel.y, false);
            if (GUILayout.Button("X>", GUILayout.Width(28))) InspectPixel(inspectedPixel.x + 1, inspectedPixel.y, false);
            if (GUILayout.Button("vY", GUILayout.Width(28))) InspectPixel(inspectedPixel.x, inspectedPixel.y - 1, false);
            if (GUILayout.Button("^Y", GUILayout.Width(28))) InspectPixel(inspectedPixel.x, inspectedPixel.y + 1, false);
            if (GUILayout.Button(useRealShadedColor ? "Cor: Real" : "Cor: Objeto", GUILayout.Width(82)))
                useRealShadedColor = !useRealShadedColor;
            if (GUILayout.Button("X", GUILayout.Width(24))) Close();
            GUILayout.EndHorizontal();

            if (!string.IsNullOrEmpty(errorMsg))
            {
                GUILayout.Label($"<color=#ff6666>{errorMsg}</color>", richLabelStyle);
                GUILayout.EndArea();
                return;
            }

            int totalSlots = insActiveK * 32;
            GUILayout.BeginHorizontal();
            Rect finalSwatch = GUILayoutUtility.GetRect(18, 18, GUILayout.Width(18), GUILayout.Height(18));
            DrawSolidRect(finalSwatch, insFinalColor);
            GUILayout.Label(
                $" <b>K={insActiveK}</b> ({totalSlots} slots) | Amostras: <b>{insNumSamples}</b> | Ocupados: <b>{insTotalOccupied}/{totalSlots}</b> | Fundo: <b>{insBgWeight * 100f:F1}%</b> | Passos: {insNumSteps}",
                richLabelStyle);
            GUILayout.EndHorizontal();

            // Matrix title
            GUILayout.Label($"<b>Matriz K × 32</b> (linhas = fatias k0..k{insActiveK - 1}, colunas = bits 31..00 do cone):", richLabelStyle);

            // Draw K x 32 occupancy matrix
            const float leftLabelW = 30f;
            const float rightLabelW = 42f;
            float availMatrixW = Mathf.Max(256f, panelW - 24f - leftLabelW - rightLabelW);
            int cellW = Mathf.Clamp(Mathf.FloorToInt(availMatrixW / 32f) - 1, 8, 15);
            int cellH = 15;
            float matrixTotalH = 14f + insActiveK * (cellH + 2f);
            Rect matRect = GUILayoutUtility.GetRect(panelW - 24f, matrixTotalH);

            // Bit index header (31..00, showing every 4th + 0)
            for (int col = 0; col < 32; col++)
            {
                int bitIdx = 31 - col;
                if (bitIdx % 4 == 0 || bitIdx == 31)
                {
                    Rect hr = new Rect(matRect.x + leftLabelW + col * (cellW + 1) - 3f, matRect.y, cellW + 6f, 12f);
                    GUI.Label(hr, bitIdx.ToString(), tinyHeaderStyle);
                }
            }

            Color emptyCol = new Color(0.16f, 0.17f, 0.21f, 1f);
            for (int k = 0; k < insActiveK; k++)
            {
                float rowY = matRect.y + 13f + k * (cellH + 2f);
                GUI.Label(new Rect(matRect.x, rowY, leftLabelW - 2f, cellH), $"k{k:D2}", tinyHeaderStyle);

                int rowOcc = 0;
                for (int col = 0; col < 32; col++)
                {
                    int bitIdx = 31 - col;
                    uint bit = 1u << bitIdx;
                    int owner = FindOwner(k, bit);
                    Rect cell = new Rect(matRect.x + leftLabelW + col * (cellW + 1), rowY, cellW, cellH);

                    if (owner >= 0)
                    {
                        rowOcc++;
                        Color c = SampleDisplayColor(owner);
                        if (selectedSample >= 0 && owner != selectedSample)
                            c = Color.Lerp(c, emptyCol, 0.78f);
                        DrawSolidRect(cell, c);
                        cellStyle.normal.textColor = ContrastTextColor(c);
                        GUI.Label(cell, SampleChar(owner), cellStyle);
                    }
                    else
                    {
                        DrawSolidRect(cell, emptyCol);
                        cellStyle.normal.textColor = new Color(0.40f, 0.42f, 0.48f);
                        GUI.Label(cell, "·", cellStyle);
                    }
                }

                GUI.Label(new Rect(matRect.x + leftLabelW + 32 * (cellW + 1) + 4f, rowY, rightLabelW, cellH), $"{rowOcc}/32", tinyHeaderStyle);
            }

            GUILayout.Space(4);

            // Sample legend + optional selected sample 6x6 cone view
            bool isTransScene = controller != null && controller.IsTransparentScene;
            GUILayout.BeginHorizontal();

            // Left: scrollable sample list (clickable to highlight in K x 32 matrix)
            listScroll = GUILayout.BeginScrollView(listScroll, GUILayout.ExpandHeight(true));
            for (int i = 0; i < samples.Count; i++)
            {
                var s = samples[i];
                bool isSel = (selectedSample == i);
                Color dispCol = SampleDisplayColor(i);
                Color baseCol = ObjectBaseColor(s.id, i, isTransScene);

                GUILayout.BeginHorizontal(GUI.skin.box);
                Rect sw1 = GUILayoutUtility.GetRect(14, 24, GUILayout.Width(14), GUILayout.Height(24));
                DrawSolidRect(sw1, dispCol);
                Rect sw2 = GUILayoutUtility.GetRect(8, 24, GUILayout.Width(8), GUILayout.Height(24));
                DrawSolidRect(sw2, baseCol);

                string prefix = isSel ? "<color=#ffee55>▶</color> " : "";
                string label = $"{prefix}<b>S{SampleChar(i)}</b> {ObjectName(s.id, isTransScene)}  |  α={s.alpha:F2}  |  <b>{s.weight * 100f:F1}%</b> ({s.claimedSlotBits}/{totalSlots})  |  cone {s.visPopcnt}/32  t={s.tS:F2}";
                if (GUILayout.Button(label, richLabelStyle))
                    selectedSample = isSel ? -1 : i;
                GUILayout.EndHorizontal();
            }

            // Sky / empty slots legend row
            int emptySlots = Mathf.Max(0, totalSlots - insTotalOccupied);
            GUILayout.BeginHorizontal(GUI.skin.box);
            Rect swSky = GUILayoutUtility.GetRect(22, 20, GUILayout.Width(22), GUILayout.Height(20));
            DrawSolidRect(swSky, emptyCol);
            GUILayout.Label($"<b>·</b>  Vazio / Céu (Sky)  |  <b>{insBgWeight * 100f:F1}%</b> ({emptySlots}/{totalSlots} slots livres)", richLabelStyle);
            GUILayout.EndHorizontal();
            GUILayout.EndScrollView();

            // Right: 6x6 cone coverage preview when a sample is selected
            if (selectedSample >= 0 && selectedSample < samples.Count)
            {
                var sel = samples[selectedSample];
                GUILayout.BeginVertical(GUI.skin.box, GUILayout.Width(122));
                GUILayout.Label($"<b>Cone 6×6 (S{SampleChar(selectedSample)})</b>", richLabelStyle);
                Rect coneRect = GUILayoutUtility.GetRect(114, 114, GUILayout.Width(114), GUILayout.Height(114));
                DrawConeGrid6x6(coneRect, 18, sel.visMask, SampleDisplayColor(selectedSample));
                GUILayout.Label($"occ={sel.occlusion:F2} ({sel.visPopcnt}/32)", tinyHeaderStyle);
                GUILayout.EndVertical();
            }

            GUILayout.EndHorizontal();
            GUILayout.EndArea();
        }
    }
}
