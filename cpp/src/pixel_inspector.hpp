#pragma once

#include <cstdint>
#include <iomanip>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

#include "comparison_utils.hpp"

struct PixelInspectSample {
    float id;
    float t_in;
    float t_s;
    float t_out;

    float occlusion;
    float weight;
    float alpha;
    float _pad0;

    float nor_x, nor_y, nor_z, _pad1;
    float nor2d_x, nor2d_y, _pad2_0, _pad2_1;
    float col_r, col_g, col_b, _pad3;

    uint32_t visMask;
    uint32_t claimedBits;
    int32_t  claimedSlots;
    int32_t  _pad4;
};

struct PixelInspectData {
    int32_t numSamples;
    int32_t activeK;
    int32_t numSteps;
    int32_t hasFullHit;

    int32_t hasSecondaryEdge;
    uint32_t unionMask;
    float finalT;
    float bgWeight;

    float finalCol[4];
    PixelInspectSample samples[16];
};

inline int popcount32(uint32_t x) {
    x = x - ((x >> 1) & 0x55555555u);
    x = (x & 0x33333333u) + ((x >> 2) & 0x33333333u);
    x = (x + (x >> 4)) & 0x0F0F0F0Fu;
    return static_cast<int>((x * 0x01010101u) >> 24);
}

inline std::string inspectMaterialName(float id) {
    int iid = static_cast<int>(id + (id >= 0.0f ? 0.5f : -0.5f));
    if (iid == 101) return "Glass Cyan (101)";
    if (iid == 102) return "Glass Amber (102)";
    if (iid == 103) return "Glass Magenta (103)";
    if (iid == 104) return "Glass Layer (104)";
    if (iid < 0) return "Sky";
    std::ostringstream oss;
    oss << "Mat " << std::fixed << std::setprecision(1) << id;
    return oss.str();
}

inline void getSamplePaletteRGB(int idx, uint8_t& r, uint8_t& g, uint8_t& b) {
    static constexpr uint8_t PALETTE[8][3] = {
        { 64, 217, 255},
        {255, 166,  51},
        {242,  89, 191},
        {115, 242, 115},
        {255, 230,  64},
        {166, 140, 255},
        {255, 102, 102},
        { 77, 230, 204},
    };
    int k = ((idx % 8) + 8) % 8;
    r = PALETTE[k][0];
    g = PALETTE[k][1];
    b = PALETTE[k][2];
}

inline void printPixelInspectReport(int px, int py, const PixelInspectData& d, const std::string& sceneLabel) {
    int n = std::max(0, std::min(16, static_cast<int>(d.numSamples)));
    float totalW = d.bgWeight;
    for (int i = 0; i < n; i++) totalW += d.samples[i].weight;

    std::cout << "\n==================== CTSS PIXEL INSPECTOR ====================\n";
    std::cout << "Pixel: (" << px << ", " << py << ") | Scene: " << sceneLabel << "\n";
    std::cout << "Samples: " << n << " | Active K: " << d.activeK
              << " | Steps: " << d.numSteps << " | FinalT: " << std::fixed << std::setprecision(3) << d.finalT << "\n";
    std::cout << "FullHit: " << (d.hasFullHit ? "YES" : "NO")
              << " | SER Secondary: " << (d.hasSecondaryEdge ? "YES" : "NO")
              << " | bgWeight: " << std::setprecision(4) << d.bgWeight
              << " | WeightSum: " << totalW << "\n";
    std::cout << "UnionMask: 0x" << std::hex << std::uppercase << std::setw(8) << std::setfill('0') << d.unionMask
              << std::dec << std::setfill(' ') << " (" << popcount32(d.unionMask) << "/32)"
              << " | FinalRGB: (" << std::setprecision(3)
              << d.finalCol[0] << ", " << d.finalCol[1] << ", " << d.finalCol[2] << ")\n";

    std::cout << "\nCone 6x6 Claimed Coverage Map (bits 31..0, sample index or '.'=bg):\n";
    int bitIdx = 31;
    for (int r = 0; r < 6; r++) {
        std::cout << "  ";
        for (int c = 0; c < 6; c++) {
            bool corner = (r == 0 || r == 5) && (c == 0 || c == 5);
            if (corner) {
                std::cout << "  ";
                continue;
            }
            uint32_t bit = 1u << bitIdx;
            char ch = '.';
            for (int s = 0; s < n; s++) {
                if (d.samples[s].claimedBits & bit) {
                    ch = (s < 10) ? static_cast<char>('0' + s) : static_cast<char>('A' + (s - 10));
                    break;
                }
            }
            std::cout << ch << ' ';
            bitIdx--;
        }
        std::cout << "\n";
    }

    std::cout << "\nIdx | Material           | alpha |  t_in  |  t_s   | t_out  |  occ   | weight | vis   | clm(sl) | visMask    | claimed    | nor2d\n";
    std::cout << "----+--------------------+-------+--------+--------+--------+--------+--------+-------+---------+------------+------------+--------------\n";
    for (int i = 0; i < n; i++) {
        const auto& s = d.samples[i];
        std::cout << std::setw(3) << i << " | "
                  << std::left << std::setw(18) << inspectMaterialName(s.id) << std::right << " | "
                  << std::fixed << std::setprecision(2) << std::setw(5) << s.alpha << " | "
                  << std::setprecision(3) << std::setw(6) << s.t_in << " | "
                  << std::setw(6) << s.t_s << " | "
                  << std::setw(6) << s.t_out << " | "
                  << std::setw(6) << s.occlusion << " | "
                  << std::setprecision(4) << std::setw(6) << s.weight << " | "
                  << std::setw(2) << popcount32(s.visMask) << "/32 | "
                  << std::setw(2) << popcount32(s.claimedBits) << "(" << std::setw(2) << s.claimedSlots << ") | "
                  << "0x" << std::hex << std::uppercase << std::setw(8) << std::setfill('0') << s.visMask << " | "
                  << "0x" << std::setw(8) << s.claimedBits << std::dec << std::setfill(' ') << " | ("
                  << std::setprecision(2) << s.nor2d_x << "," << s.nor2d_y << ")\n";
    }
    std::cout << "==============================================================\n" << std::flush;
}

inline ImageRGB renderInspectHudCard(int px, int py, const PixelInspectData& d, const std::string& sceneLabel) {
    int n = std::max(0, std::min(16, static_cast<int>(d.numSamples)));
    const int scale = 1;
    const int rowH = 14;
    const int gridAreaH = 104;
    const int W = 440;
    const int H = std::min(560, 46 + gridAreaH + std::max(1, n) * rowH + 14);

    ImageRGB img;
    img.allocate(W, H, 18, 21, 28);

    // Border & Header
    img.fillRect(0, 0, W, 1, 80, 180, 255);
    img.fillRect(0, H - 1, W, 1, 80, 180, 255);
    img.fillRect(0, 0, 1, H, 80, 180, 255);
    img.fillRect(W - 1, 0, 1, H, 80, 180, 255);

    std::ostringstream hdr;
    hdr << "PIXEL (" << px << "," << py << ") " << sceneLabel;
    drawText5x7(img, 10, 8, hdr.str(), scale, 96, 228, 255);

    std::ostringstream stats;
    stats << "Smp:" << n << " K:" << d.activeK << " Steps:" << d.numSteps
          << " bgW:" << std::fixed << std::setprecision(2) << d.bgWeight
          << (d.hasFullHit ? " HIT" : "") << (d.hasSecondaryEdge ? " SER" : "");
    drawText5x7(img, 10, 22, stats.str(), scale, 220, 228, 238);

    // Final color swatch
    uint8_t fr = static_cast<uint8_t>(std::clamp(d.finalCol[0], 0.0f, 1.0f) * 255.0f);
    uint8_t fg = static_cast<uint8_t>(std::clamp(d.finalCol[1], 0.0f, 1.0f) * 255.0f);
    uint8_t fb = static_cast<uint8_t>(std::clamp(d.finalCol[2], 0.0f, 1.0f) * 255.0f);
    img.fillRect(W - 36, 8, 24, 24, fr, fg, fb);

    // Draw 6x6 minus corners bitmask grid at left
    const int gx0 = 12;
    const int gy0 = 40;
    const int cell = 14;
    const int gap = 2;
    int bitIdx = 31;
    for (int r = 0; r < 6; r++) {
        for (int c = 0; c < 6; c++) {
            bool corner = (r == 0 || r == 5) && (c == 0 || c == 5);
            if (corner) continue;
            uint32_t bit = 1u << bitIdx;
            int cx = gx0 + c * (cell + gap);
            int cy = gy0 + r * (cell + gap);

            uint8_t cr = 40, cg = 44, cb = 54;
            char lbl = 0;
            for (int s = 0; s < n; s++) {
                if (d.samples[s].claimedBits & bit) {
                    getSamplePaletteRGB(s, cr, cg, cb);
                    lbl = (s < 10) ? static_cast<char>('0' + s) : static_cast<char>('A' + (s - 10));
                    break;
                }
            }
            img.fillRect(cx, cy, cell, cell, cr, cg, cb);
            if (lbl != 0) {
                char txt[2] = {lbl, '\0'};
                drawText5x7(img, cx + 4, cy + 4, txt, 1, 10, 12, 16);
            }
            bitIdx--;
        }
    }

    std::ostringstream mLine;
    mLine << "UNION: 0x" << std::hex << std::uppercase << std::setw(8) << std::setfill('0') << d.unionMask
          << std::dec << " (" << popcount32(d.unionMask) << "/32)";
    drawText5x7(img, 124, 46, mLine.str(), 1, 200, 210, 224);
    std::ostringstream tLine;
    tLine << "FINAL_T: " << std::fixed << std::setprecision(3) << d.finalT;
    drawText5x7(img, 124, 62, tLine.str(), 1, 180, 190, 205);

    int y = gy0 + gridAreaH;
    for (int i = 0; i < n && (y + rowH) < H; i++) {
        const auto& s = d.samples[i];
        uint8_t pr, pg, pb;
        getSamplePaletteRGB(i, pr, pg, pb);
        img.fillRect(10, y, 8, 10, pr, pg, pb);

        uint8_t sr = static_cast<uint8_t>(std::clamp(s.col_r, 0.0f, 1.0f) * 255.0f);
        uint8_t sg = static_cast<uint8_t>(std::clamp(s.col_g, 0.0f, 1.0f) * 255.0f);
        uint8_t sb = static_cast<uint8_t>(std::clamp(s.col_b, 0.0f, 1.0f) * 255.0f);
        img.fillRect(20, y, 10, 10, sr, sg, sb);

        std::ostringstream row;
        row << "S" << i << " " << inspectMaterialName(s.id)
            << " a=" << std::fixed << std::setprecision(2) << s.alpha
            << " w=" << std::setprecision(3) << s.weight
            << " c=" << popcount32(s.claimedBits) << "(" << s.claimedSlots << "s)";
        drawText5x7(img, 36, y + 1, row.str(), 1, 232, 236, 244);
        y += rowH;
    }

    return img;
}
