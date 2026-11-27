using System;
using System.Collections.Generic;
using System.IO;
using UnityEngine;

namespace shaders
{
    /// <summary>
    /// Renders crisp 5x7 bitmap-font property labels onto captured textures and stitches side-by-side comparison sheets.
    /// Zero external font or TextMeshPro dependencies.
    /// </summary>
    public static class CTSSLabelRenderer
    {
        private static readonly Dictionary<char, byte[]> Font5x7 = BuildFont();

        private static Dictionary<char, byte[]> BuildFont()
        {
            // Each char has 7 rows, 5 LSBs per row (MSB=bit4 left, bit0 right)
            return new Dictionary<char, byte[]>
            {
                [' '] = new byte[] { 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00 },
                ['!'] = new byte[] { 0x04, 0x04, 0x04, 0x04, 0x00, 0x00, 0x04 },
                ['%'] = new byte[] { 0x19, 0x19, 0x02, 0x04, 0x08, 0x13, 0x13 },
                ['('] = new byte[] { 0x02, 0x04, 0x08, 0x08, 0x08, 0x04, 0x02 },
                [')'] = new byte[] { 0x08, 0x04, 0x02, 0x02, 0x02, 0x04, 0x08 },
                ['+'] = new byte[] { 0x00, 0x04, 0x04, 0x1F, 0x04, 0x04, 0x00 },
                [','] = new byte[] { 0x00, 0x00, 0x00, 0x00, 0x04, 0x04, 0x08 },
                ['-'] = new byte[] { 0x00, 0x00, 0x00, 0x1F, 0x00, 0x00, 0x00 },
                ['.'] = new byte[] { 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x04 },
                ['/'] = new byte[] { 0x01, 0x01, 0x02, 0x04, 0x08, 0x10, 0x10 },
                [':'] = new byte[] { 0x00, 0x04, 0x00, 0x00, 0x04, 0x00, 0x00 },
                ['='] = new byte[] { 0x00, 0x00, 0x1F, 0x00, 0x1F, 0x00, 0x00 },
                ['['] = new byte[] { 0x0E, 0x08, 0x08, 0x08, 0x08, 0x08, 0x0E },
                [']'] = new byte[] { 0x0E, 0x02, 0x02, 0x02, 0x02, 0x02, 0x0E },
                ['_'] = new byte[] { 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x1F },
                ['|'] = new byte[] { 0x04, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04 },
                ['0'] = new byte[] { 0x0E, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0E },
                ['1'] = new byte[] { 0x04, 0x0C, 0x04, 0x04, 0x04, 0x04, 0x0E },
                ['2'] = new byte[] { 0x0E, 0x11, 0x01, 0x02, 0x04, 0x08, 0x1F },
                ['3'] = new byte[] { 0x1F, 0x02, 0x04, 0x02, 0x01, 0x11, 0x0E },
                ['4'] = new byte[] { 0x02, 0x06, 0x0A, 0x12, 0x1F, 0x02, 0x02 },
                ['5'] = new byte[] { 0x1F, 0x10, 0x1E, 0x01, 0x01, 0x11, 0x0E },
                ['6'] = new byte[] { 0x06, 0x08, 0x10, 0x1E, 0x11, 0x11, 0x0E },
                ['7'] = new byte[] { 0x1F, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08 },
                ['8'] = new byte[] { 0x0E, 0x11, 0x11, 0x0E, 0x11, 0x11, 0x0E },
                ['9'] = new byte[] { 0x0E, 0x11, 0x11, 0x0F, 0x01, 0x02, 0x0C },
                ['A'] = new byte[] { 0x0E, 0x11, 0x11, 0x1F, 0x11, 0x11, 0x11 },
                ['B'] = new byte[] { 0x1E, 0x11, 0x11, 0x1E, 0x11, 0x11, 0x1E },
                ['C'] = new byte[] { 0x0E, 0x11, 0x10, 0x10, 0x10, 0x11, 0x0E },
                ['D'] = new byte[] { 0x1C, 0x12, 0x11, 0x11, 0x11, 0x12, 0x1C },
                ['E'] = new byte[] { 0x1F, 0x10, 0x10, 0x1E, 0x10, 0x10, 0x1F },
                ['F'] = new byte[] { 0x1F, 0x10, 0x10, 0x1E, 0x10, 0x10, 0x10 },
                ['G'] = new byte[] { 0x0E, 0x11, 0x10, 0x17, 0x11, 0x11, 0x0F },
                ['H'] = new byte[] { 0x11, 0x11, 0x11, 0x1F, 0x11, 0x11, 0x11 },
                ['I'] = new byte[] { 0x0E, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0E },
                ['J'] = new byte[] { 0x07, 0x02, 0x02, 0x02, 0x02, 0x12, 0x0C },
                ['K'] = new byte[] { 0x11, 0x12, 0x14, 0x18, 0x14, 0x12, 0x11 },
                ['L'] = new byte[] { 0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x1F },
                ['M'] = new byte[] { 0x11, 0x1B, 0x15, 0x15, 0x11, 0x11, 0x11 },
                ['N'] = new byte[] { 0x11, 0x11, 0x19, 0x15, 0x13, 0x11, 0x11 },
                ['O'] = new byte[] { 0x0E, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0E },
                ['P'] = new byte[] { 0x1E, 0x11, 0x11, 0x1E, 0x10, 0x10, 0x10 },
                ['Q'] = new byte[] { 0x0E, 0x11, 0x11, 0x11, 0x15, 0x12, 0x0D },
                ['R'] = new byte[] { 0x1E, 0x11, 0x11, 0x1E, 0x14, 0x12, 0x11 },
                ['S'] = new byte[] { 0x0F, 0x10, 0x10, 0x0E, 0x01, 0x01, 0x1E },
                ['T'] = new byte[] { 0x1F, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04 },
                ['U'] = new byte[] { 0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0E },
                ['V'] = new byte[] { 0x11, 0x11, 0x11, 0x11, 0x11, 0x0A, 0x04 },
                ['W'] = new byte[] { 0x11, 0x11, 0x11, 0x15, 0x15, 0x1B, 0x11 },
                ['X'] = new byte[] { 0x11, 0x11, 0x0A, 0x04, 0x0A, 0x11, 0x11 },
                ['Y'] = new byte[] { 0x11, 0x11, 0x0A, 0x04, 0x04, 0x04, 0x04 },
                ['Z'] = new byte[] { 0x1F, 0x01, 0x02, 0x04, 0x08, 0x10, 0x1F },
                ['a'] = new byte[] { 0x00, 0x00, 0x0E, 0x01, 0x0F, 0x11, 0x0F },
                ['b'] = new byte[] { 0x10, 0x10, 0x1E, 0x11, 0x11, 0x11, 0x1E },
                ['c'] = new byte[] { 0x00, 0x00, 0x0E, 0x10, 0x10, 0x11, 0x0E },
                ['d'] = new byte[] { 0x01, 0x01, 0x0F, 0x11, 0x11, 0x11, 0x0F },
                ['e'] = new byte[] { 0x00, 0x00, 0x0E, 0x11, 0x1F, 0x10, 0x0E },
                ['f'] = new byte[] { 0x06, 0x08, 0x08, 0x1E, 0x08, 0x08, 0x08 },
                ['g'] = new byte[] { 0x00, 0x0F, 0x11, 0x11, 0x0F, 0x01, 0x0E },
                ['h'] = new byte[] { 0x10, 0x10, 0x1E, 0x11, 0x11, 0x11, 0x11 },
                ['i'] = new byte[] { 0x04, 0x00, 0x0C, 0x04, 0x04, 0x04, 0x0E },
                ['j'] = new byte[] { 0x02, 0x00, 0x06, 0x02, 0x02, 0x12, 0x0C },
                ['k'] = new byte[] { 0x10, 0x10, 0x12, 0x14, 0x18, 0x14, 0x12 },
                ['l'] = new byte[] { 0x0C, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0E },
                ['m'] = new byte[] { 0x00, 0x00, 0x1A, 0x15, 0x15, 0x11, 0x11 },
                ['n'] = new byte[] { 0x00, 0x00, 0x1E, 0x11, 0x11, 0x11, 0x11 },
                ['o'] = new byte[] { 0x00, 0x00, 0x0E, 0x11, 0x11, 0x11, 0x0E },
                ['p'] = new byte[] { 0x00, 0x1E, 0x11, 0x11, 0x1E, 0x10, 0x10 },
                ['q'] = new byte[] { 0x00, 0x0F, 0x11, 0x11, 0x0F, 0x01, 0x01 },
                ['r'] = new byte[] { 0x00, 0x00, 0x16, 0x19, 0x10, 0x10, 0x10 },
                ['s'] = new byte[] { 0x00, 0x00, 0x0F, 0x10, 0x0E, 0x01, 0x1E },
                ['t'] = new byte[] { 0x08, 0x08, 0x1E, 0x08, 0x08, 0x09, 0x06 },
                ['u'] = new byte[] { 0x00, 0x00, 0x11, 0x11, 0x11, 0x13, 0x0D },
                ['v'] = new byte[] { 0x00, 0x00, 0x11, 0x11, 0x11, 0x0A, 0x04 },
                ['w'] = new byte[] { 0x00, 0x00, 0x11, 0x11, 0x15, 0x15, 0x0A },
                ['x'] = new byte[] { 0x00, 0x00, 0x11, 0x0A, 0x04, 0x0A, 0x11 },
                ['y'] = new byte[] { 0x00, 0x11, 0x11, 0x0F, 0x01, 0x02, 0x0C },
                ['z'] = new byte[] { 0x00, 0x00, 0x1F, 0x02, 0x04, 0x08, 0x1F }
            };
        }

        private static void DrawText(Color32[] buf, int texW, int texH, int x0, int yTop, string text, int scale, Color32 col)
        {
            if (string.IsNullOrEmpty(text)) return;
            int cursorX = x0;
            int stepX = 6 * scale;

            for (int cIdx = 0; cIdx < text.Length; cIdx++)
            {
                if (cursorX + 5 * scale >= texW - 4) break;
                char ch = text[cIdx];
                if (!Font5x7.TryGetValue(ch, out byte[] rows))
                {
                    rows = Font5x7[' '];
                }

                for (int r = 0; r < 7; r++)
                {
                    byte rowBits = rows[r];
                    for (int c = 0; c < 5; c++)
                    {
                        if ((rowBits & (1 << (4 - c))) == 0) continue;
                        for (int sy = 0; sy < scale; sy++)
                        {
                            int pyFromTop = yTop + r * scale + sy;
                            int py = texH - 1 - pyFromTop; // Texture2D origin is bottom-left
                            if (py < 0 || py >= texH) continue;
                            for (int sx = 0; sx < scale; sx++)
                            {
                                int px = cursorX + c * scale + sx;
                                if (px >= 0 && px < texW)
                                {
                                    buf[py * texW + px] = col;
                                }
                            }
                        }
                    }
                }
                cursorX += stepX;
            }
        }

        public static Texture2D AttachLabelHeader(Texture2D source, string[] lines, Color32 accentColor)
        {
            int w = source.width;
            int srcH = source.height;
            int scale = (w >= 900) ? 2 : 1;
            int lineSpacing = 10 * scale;
            int padTop = 8 * scale;
            int padBottom = 10 * scale;
            int lineCount = (lines != null) ? lines.Length : 0;
            int headerH = padTop + lineCount * lineSpacing + padBottom;
            int totalH = srcH + headerH;

            Color32[] srcPixels = source.GetPixels32();
            Color32[] outPixels = new Color32[w * totalH];

            Color32 bg = new Color32(15, 23, 42, 255);
            Color32 textCol = new Color32(226, 232, 240, 255);
            Color32 titleCol = new Color32(248, 250, 252, 255);

            // Copy source render into lower region (y = 0 .. srcH - 1)
            Array.Copy(srcPixels, 0, outPixels, 0, srcPixels.Length);

            // Fill header region (y = srcH .. totalH - 1)
            for (int y = srcH; y < totalH; y++)
            {
                Color32 rowCol = (y < srcH + 3) ? accentColor : bg;
                int rowOffset = y * w;
                for (int x = 0; x < w; x++)
                {
                    outPixels[rowOffset + x] = rowCol;
                }
            }

            if (lines != null)
            {
                for (int i = 0; i < lines.Length; i++)
                {
                    int yTop = padTop + i * lineSpacing;
                    DrawText(outPixels, w, totalH, 10 * scale, yTop, lines[i], scale, (i == 0) ? titleCol : textCol);
                }
            }

            Texture2D labeled = new Texture2D(w, totalH, TextureFormat.RGBA32, false);
            labeled.SetPixels32(outPixels);
            labeled.Apply();
            return labeled;
        }

        public static Texture2D StitchSideBySideGrid(IList<Texture2D> panels, int columns, int gap = 8)
        {
            if (panels == null || panels.Count == 0) return null;
            columns = Mathf.Clamp(columns, 1, panels.Count);
            int rows = Mathf.CeilToInt((float)panels.Count / columns);

            int cellW = 0;
            int cellH = 0;
            for (int i = 0; i < panels.Count; i++)
            {
                if (panels[i] != null)
                {
                    cellW = Mathf.Max(cellW, panels[i].width);
                    cellH = Mathf.Max(cellH, panels[i].height);
                }
            }

            int totalW = columns * cellW + (columns + 1) * gap;
            int totalH = rows * cellH + (rows + 1) * gap;
            Color32[] canvas = new Color32[totalW * totalH];
            Color32 bg = new Color32(2, 6, 23, 255);
            for (int i = 0; i < canvas.Length; i++) canvas[i] = bg;

            for (int idx = 0; idx < panels.Count; idx++)
            {
                Texture2D p = panels[idx];
                if (p == null) continue;
                int col = idx % columns;
                int row = idx / columns;

                int dstX0 = gap + col * (cellW + gap);
                // row 0 at top -> highest Y in Texture2D
                int dstY0 = totalH - gap - (row + 1) * cellH - row * gap;

                Color32[] src = p.GetPixels32();
                int pw = p.width;
                int ph = p.height;
                for (int y = 0; y < ph; y++)
                {
                    Array.Copy(src, y * pw, canvas, (dstY0 + y) * totalW + dstX0, pw);
                }
            }

            Texture2D sheet = new Texture2D(totalW, totalH, TextureFormat.RGBA32, false);
            sheet.SetPixels32(canvas);
            sheet.Apply();
            return sheet;
        }

        public static void SavePng(Texture2D tex, string filePath)
        {
            if (tex == null) return;
            string dir = Path.GetDirectoryName(filePath);
            if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir))
            {
                Directory.CreateDirectory(dir);
            }
            File.WriteAllBytes(filePath, tex.EncodeToPNG());
        }
    }
}
