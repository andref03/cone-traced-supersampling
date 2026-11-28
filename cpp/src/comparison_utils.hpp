#pragma once

#include <algorithm>
#include <array>
#include <cctype>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <iomanip>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

enum TraversalMode : int {
    TRAVERSAL_LEGACY_SINGLE = 0,
    TRAVERSAL_LEGACY_JUMP   = 1,
    TRAVERSAL_SKIP_MASK     = 2,
    TRAVERSAL_INVERSE_SDF   = 3,
    TRAVERSAL_SKIP_BORDER   = 4,
};

enum BitmaskMode : int {
    BITMASK_LEGACY_BREAK    = 0,
    BITMASK_FIXED_SPILLOVER = 1,
    BITMASK_DYNAMIC_MULT    = 2,
};

enum ShadowMode : int {
    SHADOW_OPAQUE             = 0,
    SHADOW_TRANSLUCENT_SCALAR = 1,
    SHADOW_TRANSLUCENT_COLOR  = 2,
};

inline const char* sceneName(int id) {
    switch (id) {
        case 1: return "Primitives";
        case 2: return "Transparency (Base)";
        case 3: return "Sponza";
        case 4: return "Grid Box";
        case 5: return "Transparency (2 Layers)";
        case 6: return "Transparency Row (3 Layers)";
        case 7: return "Transparency 9 Layers";
        default: return "Unknown";
    }
}

inline const char* traversalModeName(int m) {
    switch (m) {
        case TRAVERSAL_LEGACY_SINGLE: return "SingleSkip";
        case TRAVERSAL_LEGACY_JUMP:   return "Jump0.18";
        case TRAVERSAL_SKIP_MASK:     return "SkipMask";
        case TRAVERSAL_INVERSE_SDF:   return "InverseSDF";
        case TRAVERSAL_SKIP_BORDER:   return "SkipBorder";
        default: return "Unknown";
    }
}

inline const char* bitmaskModeName(int m) {
    switch (m) {
        case BITMASK_LEGACY_BREAK:    return "Break";
        case BITMASK_FIXED_SPILLOVER: return "Spillover";
        case BITMASK_DYNAMIC_MULT:    return "DynMult";
        default: return "Unknown";
    }
}

inline const char* shadowModeName(int m) {
    switch (m) {
        case SHADOW_OPAQUE:             return "Opaque";
        case SHADOW_TRANSLUCENT_SCALAR: return "Scalar";
        case SHADOW_TRANSLUCENT_COLOR:  return "Colored";
        default: return "Unknown";
    }
}

struct VariationConfig {
    std::string id;
    std::string label;
    bool use_ctss = true;
    bool use_ser = true;
    bool use_transp = false;
    int traversal_mode = TRAVERSAL_INVERSE_SDF;
    int bitmask_mode = BITMASK_DYNAMIC_MULT;
    int shadow_mode = SHADOW_TRANSLUCENT_COLOR;
    int aa_factor = 1;

    std::string cacheKey(int sceneId) const {
        std::ostringstream oss;
        oss << "S" << sceneId
            << "_C" << (use_ctss ? 1 : 0)
            << "_E" << (use_ser ? 1 : 0)
            << "_T" << (use_transp ? 1 : 0)
            << "_TR" << traversal_mode
            << "_BM" << bitmask_mode
            << "_SH" << shadow_mode;
        return oss.str();
    }

    std::string defineBlock() const {
        std::ostringstream oss;
        oss << "#define CTSS_ISOLATED_VARIANT 1\n"
            << "#define CTSS_CFG_USE_CTSS " << (use_ctss ? 1 : 0) << "\n"
            << "#define CTSS_CFG_USE_SER " << (use_ser ? 1 : 0) << "\n"
            << "#define CTSS_CFG_USE_TRANSP " << (use_transp ? 1 : 0) << "\n"
            << "#define CTSS_CFG_TRAVERSAL " << traversal_mode << "\n"
            << "#define CTSS_CFG_BITMASK " << bitmask_mode << "\n"
            << "#define CTSS_CFG_SHADOW " << shadow_mode << "\n";
        return oss.str();
    }

    std::string propLine(int kDepth, double meanMs, double fps) const {
        std::ostringstream oss;
        oss << "CTSS:" << (use_ctss ? 1 : 0)
            << " SER:" << (use_ser ? 1 : 0)
            << " TRANSP:" << (use_transp ? 1 : 0)
            << " AA:" << aa_factor << "X" << aa_factor;
        if (use_ctss && use_transp) {
            oss << " TRAV:" << traversalModeName(traversal_mode)
                << " MASK:" << bitmaskModeName(bitmask_mode)
                << " SHD:" << shadowModeName(shadow_mode)
                << " K:" << kDepth;
        }
        oss << " | " << std::fixed << std::setprecision(2) << meanMs << "MS ("
            << std::setprecision(1) << fps << " FPS)";
        return oss.str();
    }
};

inline std::vector<VariationConfig> buildBenchmarkVariations(bool isTranspScene, bool includeSSAA) {
    std::vector<VariationConfig> vars;
    // Row 0: Non-transparent baselines
    vars.push_back({"01_sphere_trace", "SphereTrace (1spp)", false, false, false,
                    TRAVERSAL_INVERSE_SDF, BITMASK_DYNAMIC_MULT, SHADOW_OPAQUE, 1});
    vars.push_back({"02_ctss_only", "CTSS Only (1spp)", true, false, false,
                    TRAVERSAL_INVERSE_SDF, BITMASK_DYNAMIC_MULT, SHADOW_OPAQUE, 1});
    vars.push_back({"03_ctss_ser", "CTSS+SER (1spp)", true, true, false,
                    TRAVERSAL_INVERSE_SDF, BITMASK_DYNAMIC_MULT, SHADOW_OPAQUE, 1});

    if (isTranspScene) {
        // 2D Matrix (4 Traversal rows x 3 Bitmask cols), Shadow locked to Colored
        // Row 1: LegacySingle
        vars.push_back({"04_single_break", "SingleSkip + Break", true, true, true,
                        TRAVERSAL_LEGACY_SINGLE, BITMASK_LEGACY_BREAK, SHADOW_TRANSLUCENT_COLOR, 1});
        vars.push_back({"05_single_spill", "SingleSkip + Spill", true, true, true,
                        TRAVERSAL_LEGACY_SINGLE, BITMASK_FIXED_SPILLOVER, SHADOW_TRANSLUCENT_COLOR, 1});
        vars.push_back({"06_single_dynk", "SingleSkip + DynMult", true, true, true,
                        TRAVERSAL_LEGACY_SINGLE, BITMASK_DYNAMIC_MULT, SHADOW_TRANSLUCENT_COLOR, 1});
        // Row 2: LegacyJump (0.18)
        vars.push_back({"07_jump_break", "Jump(0.18) + Break", true, true, true,
                        TRAVERSAL_LEGACY_JUMP, BITMASK_LEGACY_BREAK, SHADOW_TRANSLUCENT_COLOR, 1});
        vars.push_back({"08_jump_spill", "Jump(0.18) + Spill", true, true, true,
                        TRAVERSAL_LEGACY_JUMP, BITMASK_FIXED_SPILLOVER, SHADOW_TRANSLUCENT_COLOR, 1});
        vars.push_back({"09_jump_dynk", "Jump(0.18) + DynMult", true, true, true,
                        TRAVERSAL_LEGACY_JUMP, BITMASK_DYNAMIC_MULT, SHADOW_TRANSLUCENT_COLOR, 1});
        // Row 3: SkipMask
        vars.push_back({"10_skip_break", "SkipMask + Break", true, true, true,
                        TRAVERSAL_SKIP_MASK, BITMASK_LEGACY_BREAK, SHADOW_TRANSLUCENT_COLOR, 1});
        vars.push_back({"11_skip_spill", "SkipMask + Spill", true, true, true,
                        TRAVERSAL_SKIP_MASK, BITMASK_FIXED_SPILLOVER, SHADOW_TRANSLUCENT_COLOR, 1});
        vars.push_back({"12_skip_dynk", "SkipMask + DynMult", true, true, true,
                        TRAVERSAL_SKIP_MASK, BITMASK_DYNAMIC_MULT, SHADOW_TRANSLUCENT_COLOR, 1});
        // Row 4: SkipBorder (SkipMask + h.x<=eps)
        vars.push_back({"13_skipborder_break", "Skip+Border + Break", true, true, true,
                        TRAVERSAL_SKIP_BORDER, BITMASK_LEGACY_BREAK, SHADOW_TRANSLUCENT_COLOR, 1});
        vars.push_back({"14_skipborder_spill", "Skip+Border + Spill", true, true, true,
                        TRAVERSAL_SKIP_BORDER, BITMASK_FIXED_SPILLOVER, SHADOW_TRANSLUCENT_COLOR, 1});
        vars.push_back({"15_skipborder_dynk", "Skip+Border + DynMult", true, true, true,
                        TRAVERSAL_SKIP_BORDER, BITMASK_DYNAMIC_MULT, SHADOW_TRANSLUCENT_COLOR, 1});
        // Row 5: InverseSDF
        vars.push_back({"16_invsdf_break", "InvSDF + Break", true, true, true,
                        TRAVERSAL_INVERSE_SDF, BITMASK_LEGACY_BREAK, SHADOW_TRANSLUCENT_COLOR, 1});
        vars.push_back({"17_invsdf_spill", "InvSDF + Spill", true, true, true,
                        TRAVERSAL_INVERSE_SDF, BITMASK_FIXED_SPILLOVER, SHADOW_TRANSLUCENT_COLOR, 1});
        vars.push_back({"18_invsdf_dynk", "InvSDF + DynMult", true, true, true,
                        TRAVERSAL_INVERSE_SDF, BITMASK_DYNAMIC_MULT, SHADOW_TRANSLUCENT_COLOR, 1});
    }

    if (includeSSAA) {
        vars.push_back({"19_ssaa_2x2", "SSAA 2x2 (4spp)", false, false, false,
                        TRAVERSAL_INVERSE_SDF, BITMASK_DYNAMIC_MULT, SHADOW_OPAQUE, 2});
        vars.push_back({"20_ssaa_4x4", "SSAA 4x4 (16spp)", false, false, false,
                        TRAVERSAL_INVERSE_SDF, BITMASK_DYNAMIC_MULT, SHADOW_OPAQUE, 4});
    }
    return vars;
}

struct ImageRGB {
    int width = 0;
    int height = 0;
    std::vector<unsigned char> pixels; // top-to-bottom RGB

    void allocate(int w, int h, unsigned char r = 0, unsigned char g = 0, unsigned char b = 0) {
        width = w;
        height = h;
        pixels.resize(static_cast<size_t>(w) * h * 3);
        fillRect(0, 0, w, h, r, g, b);
    }

    void setPixel(int x, int y, unsigned char r, unsigned char g, unsigned char b) {
        if (x < 0 || x >= width || y < 0 || y >= height) return;
        size_t idx = (static_cast<size_t>(y) * width + x) * 3;
        pixels[idx + 0] = r;
        pixels[idx + 1] = g;
        pixels[idx + 2] = b;
    }

    void fillRect(int x0, int y0, int w, int h, unsigned char r, unsigned char g, unsigned char b) {
        int xEnd = std::min(width, x0 + w);
        int yEnd = std::min(height, y0 + h);
        x0 = std::max(0, x0);
        y0 = std::max(0, y0);
        for (int y = y0; y < yEnd; y++) {
            for (int x = x0; x < xEnd; x++) {
                setPixel(x, y, r, g, b);
            }
        }
    }

    void blitFrom(const ImageRGB& src, int dstX, int dstY) {
        for (int y = 0; y < src.height; y++) {
            int dy = dstY + y;
            if (dy < 0 || dy >= height) continue;
            for (int x = 0; x < src.width; x++) {
                int dx = dstX + x;
                if (dx < 0 || dx >= width) continue;
                size_t si = (static_cast<size_t>(y) * src.width + x) * 3;
                size_t di = (static_cast<size_t>(dy) * width + dx) * 3;
                pixels[di + 0] = src.pixels[si + 0];
                pixels[di + 1] = src.pixels[si + 1];
                pixels[di + 2] = src.pixels[si + 2];
            }
        }
    }

    bool savePPM(const std::string& path) const {
        std::ofstream out(path, std::ios::binary);
        if (!out.is_open()) return false;
        out << "P6\n" << width << " " << height << "\n255\n";
        out.write(reinterpret_cast<const char*>(pixels.data()), static_cast<std::streamsize>(pixels.size()));
        return out.good();
    }
};

// 5x7 ASCII bitmap font (5 columns per char stored in lower 5 bits of each of 7 rows)
inline std::array<uint8_t, 7> glyph5x7(char ch) {
    char c = static_cast<char>(std::toupper(static_cast<unsigned char>(ch)));
    switch (c) {
        case 'A': return {0x0E,0x11,0x11,0x1F,0x11,0x11,0x11};
        case 'B': return {0x1E,0x11,0x11,0x1E,0x11,0x11,0x1E};
        case 'C': return {0x0E,0x11,0x10,0x10,0x10,0x11,0x0E};
        case 'D': return {0x1C,0x12,0x11,0x11,0x11,0x12,0x1C};
        case 'E': return {0x1F,0x10,0x10,0x1E,0x10,0x10,0x1F};
        case 'F': return {0x1F,0x10,0x10,0x1E,0x10,0x10,0x10};
        case 'G': return {0x0E,0x11,0x10,0x17,0x11,0x11,0x0F};
        case 'H': return {0x11,0x11,0x11,0x1F,0x11,0x11,0x11};
        case 'I': return {0x0E,0x04,0x04,0x04,0x04,0x04,0x0E};
        case 'J': return {0x07,0x02,0x02,0x02,0x02,0x12,0x0C};
        case 'K': return {0x11,0x12,0x14,0x18,0x14,0x12,0x11};
        case 'L': return {0x10,0x10,0x10,0x10,0x10,0x10,0x1F};
        case 'M': return {0x11,0x1B,0x15,0x15,0x11,0x11,0x11};
        case 'N': return {0x11,0x19,0x15,0x13,0x11,0x11,0x11};
        case 'O': return {0x0E,0x11,0x11,0x11,0x11,0x11,0x0E};
        case 'P': return {0x1E,0x11,0x11,0x1E,0x10,0x10,0x10};
        case 'Q': return {0x0E,0x11,0x11,0x11,0x15,0x12,0x0D};
        case 'R': return {0x1E,0x11,0x11,0x1E,0x14,0x12,0x11};
        case 'S': return {0x0F,0x10,0x10,0x0E,0x01,0x01,0x1E};
        case 'T': return {0x1F,0x04,0x04,0x04,0x04,0x04,0x04};
        case 'U': return {0x11,0x11,0x11,0x11,0x11,0x11,0x0E};
        case 'V': return {0x11,0x11,0x11,0x11,0x11,0x0A,0x04};
        case 'W': return {0x11,0x11,0x11,0x15,0x15,0x1B,0x11};
        case 'X': return {0x11,0x11,0x0A,0x04,0x0A,0x11,0x11};
        case 'Y': return {0x11,0x11,0x0A,0x04,0x04,0x04,0x04};
        case 'Z': return {0x1F,0x01,0x02,0x04,0x08,0x10,0x1F};
        case '0': return {0x0E,0x11,0x13,0x15,0x19,0x11,0x0E};
        case '1': return {0x04,0x0C,0x04,0x04,0x04,0x04,0x0E};
        case '2': return {0x0E,0x11,0x01,0x02,0x04,0x08,0x1F};
        case '3': return {0x1E,0x01,0x01,0x0E,0x01,0x01,0x1E};
        case '4': return {0x02,0x06,0x0A,0x12,0x1F,0x02,0x02};
        case '5': return {0x1F,0x10,0x1E,0x01,0x01,0x11,0x0E};
        case '6': return {0x06,0x08,0x10,0x1E,0x11,0x11,0x0E};
        case '7': return {0x1F,0x01,0x02,0x04,0x08,0x08,0x08};
        case '8': return {0x0E,0x11,0x11,0x0E,0x11,0x11,0x0E};
        case '9': return {0x0E,0x11,0x11,0x0F,0x01,0x02,0x0C};
        case ':': return {0x00,0x04,0x04,0x00,0x04,0x04,0x00};
        case '.': return {0x00,0x00,0x00,0x00,0x00,0x06,0x06};
        case ',': return {0x00,0x00,0x00,0x00,0x00,0x04,0x08};
        case '+': return {0x00,0x04,0x04,0x1F,0x04,0x04,0x00};
        case '-': return {0x00,0x00,0x00,0x1F,0x00,0x00,0x00};
        case '_': return {0x00,0x00,0x00,0x00,0x00,0x00,0x1F};
        case '|': return {0x04,0x04,0x04,0x04,0x04,0x04,0x04};
        case '/': return {0x01,0x02,0x02,0x04,0x08,0x08,0x10};
        case '(': return {0x02,0x04,0x08,0x08,0x08,0x04,0x02};
        case ')': return {0x08,0x04,0x02,0x02,0x02,0x04,0x08};
        case '[': return {0x0E,0x08,0x08,0x08,0x08,0x08,0x0E};
        case ']': return {0x0E,0x02,0x02,0x02,0x02,0x02,0x0E};
        case '=': return {0x00,0x00,0x1F,0x00,0x1F,0x00,0x00};
        case '%': return {0x19,0x1A,0x02,0x04,0x08,0x0B,0x13};
        default:  return {0x00,0x00,0x00,0x00,0x00,0x00,0x00};
    }
}

inline void drawText5x7(ImageRGB& img, int x, int y, const std::string& text, int scale,
                        unsigned char r, unsigned char g, unsigned char b) {
    int curX = x;
    int advance = 6 * scale;
    for (char c : text) {
        if (curX + 5 * scale > img.width - 4) break;
        auto rows = glyph5x7(c);
        for (int ry = 0; ry < 7; ry++) {
            uint8_t rowBits = rows[ry];
            for (int rx = 0; rx < 5; rx++) {
                if (rowBits & (1u << (4 - rx))) {
                    img.fillRect(curX + rx * scale, y + ry * scale, scale, scale, r, g, b);
                }
            }
        }
        curX += advance;
    }
}

inline ImageRGB attachLabeledHeader(const ImageRGB& frame, const std::string& title,
                                    const std::string& detailsLine) {
    int scale = std::max(1, frame.width / 640);
    int padX = 8 * scale;
    int padY = 5 * scale;
    int lineGap = 4 * scale;
    int dividerH = std::max(2, scale);
    int headerH = padY * 2 + 7 * scale * 2 + lineGap + dividerH;

    ImageRGB out;
    out.allocate(frame.width, frame.height + headerH, 18, 22, 32);
    out.fillRect(0, headerH - dividerH, frame.width, dividerH, 68, 136, 198);
    drawText5x7(out, padX, padY, title, scale, 96, 228, 255);
    drawText5x7(out, padX, padY + 7 * scale + lineGap, detailsLine, scale, 228, 234, 244);
    out.blitFrom(frame, 0, headerH);
    return out;
}

inline ImageRGB composeSideBySideGrid(const std::vector<ImageRGB>& panels, int cols, int gapPx = 4) {
    if (panels.empty()) return {};
    cols = std::max(1, std::min(cols, static_cast<int>(panels.size())));
    int rows = (static_cast<int>(panels.size()) + cols - 1) / cols;
    int cellW = panels[0].width;
    int cellH = panels[0].height;

    int totalW = cols * cellW + (cols - 1) * gapPx;
    int totalH = rows * cellH + (rows - 1) * gapPx;
    ImageRGB grid;
    grid.allocate(totalW, totalH, 10, 12, 18);

    for (size_t i = 0; i < panels.size(); i++) {
        int r = static_cast<int>(i) / cols;
        int c = static_cast<int>(i) % cols;
        grid.blitFrom(panels[i], c * (cellW + gapPx), r * (cellH + gapPx));
    }
    return grid;
}
