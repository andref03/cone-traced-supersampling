#pragma once

#include <algorithm>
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

    uint32_t kMasks[32];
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
    static constexpr uint8_t PALETTE[10][3] = {
        { 64, 217, 255}, // 0 Cyan
        {255, 166,  51}, // 1 Amber
        {242,  89, 191}, // 2 Magenta
        {115, 242, 115}, // 3 Green
        {255, 230,  64}, // 4 Yellow
        {166, 140, 255}, // 5 Purple
        {255, 102, 102}, // 6 Coral Red
        { 77, 230, 204}, // 7 Teal
        {120, 185, 255}, // 8 Sky Blue
        {235, 205, 145}, // 9 Sand/Opaque
    };
    int k = ((idx % 10) + 10) % 10;
    r = PALETTE[k][0];
    g = PALETTE[k][1];
    b = PALETTE[k][2];
}

inline char sampleLabelChar(int s) {
    return (s < 10) ? static_cast<char>('0' + s) : static_cast<char>('A' + (s - 10));
}

inline int findSliceBitOwner(const PixelInspectData& d, int nSamples, int k, uint32_t bitMask) {
    for (int s = 0; s < nSamples; s++) {
        if (d.samples[s].kMasks[k] & bitMask) {
            return s;
        }
    }
    return -1;
}

inline void printPixelInspectReport(int px, int py, const PixelInspectData& d, const std::string& sceneLabel) {
    int n = std::max(0, std::min(16, static_cast<int>(d.numSamples)));
    int K = std::max(1, std::min(32, static_cast<int>(d.activeK)));
    float totalW = d.bgWeight;
    for (int i = 0; i < n; i++) totalW += d.samples[i].weight;

    std::cout << "\n==================== CTSS PIXEL INSPECTOR ====================\n";
    std::cout << "Pixel: (" << px << ", " << py << ") | Scene: " << sceneLabel << "\n";
    std::cout << "Samples: " << n << " | Active K: " << K
              << " (" << (K * 32) << " slots) | Steps: " << d.numSteps
              << " | FinalT: " << std::fixed << std::setprecision(3) << d.finalT << "\n";
    std::cout << "FullHit: " << (d.hasFullHit ? "YES" : "NO")
              << " | SER Secondary: " << (d.hasSecondaryEdge ? "YES" : "NO")
              << " | bgWeight: " << std::setprecision(4) << d.bgWeight
              << " | WeightSum: " << totalW << "\n";
    std::cout << "UnionMask: 0x" << std::hex << std::uppercase << std::setw(8) << std::setfill('0') << d.unionMask
              << std::dec << std::setfill(' ') << " (" << popcount32(d.unionMask) << "/32)"
              << " | FinalRGB: (" << std::setprecision(3)
              << d.finalCol[0] << ", " << d.finalCol[1] << ", " << d.finalCol[2] << ")\n";

    std::cout << "\nCone 6x6 Front-Most Coverage Map (bits 31..0):\n";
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
                    ch = sampleLabelChar(s);
                    break;
                }
            }
            std::cout << ch << ' ';
            bitIdx--;
        }
        std::cout << "\n";
    }

    std::cout << "\nK-Bitmask Depth Stack (" << K << " slices x 32 cone bits, bits 31..00):\n";
    std::cout << "      33222222222211111111110000000000\n";
    std::cout << "      10987654321098765432109876543210  occ\n";
    for (int k = 0; k < K; k++) {
        uint32_t sliceMask = 0u;
        std::cout << "  k" << std::setw(2) << std::setfill('0') << k << std::setfill(' ') << " ";
        for (int b = 31; b >= 0; b--) {
            uint32_t bit = 1u << b;
            int owner = findSliceBitOwner(d, n, k, bit);
            if (owner >= 0) {
                sliceMask |= bit;
                std::cout << sampleLabelChar(owner);
            } else {
                std::cout << '.';
            }
        }
        std::cout << "  " << std::setw(2) << popcount32(sliceMask) << "/32 (0x"
                  << std::hex << std::uppercase << std::setw(8) << std::setfill('0') << sliceMask
                  << std::dec << std::setfill(' ') << ")\n";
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

inline void drawMiniConeGrid(ImageRGB& img, int x0, int y0, int cell, int gap,
                             uint32_t visMask, uint32_t claimedBits,
                             uint8_t pr, uint8_t pg, uint8_t pb) {
    int bitIdx = 31;
    for (int r = 0; r < 6; r++) {
        for (int c = 0; c < 6; c++) {
            bool corner = (r == 0 || r == 5) && (c == 0 || c == 5);
            if (corner) continue;
            uint32_t bit = 1u << bitIdx;
            int cx = x0 + c * (cell + gap);
            int cy = y0 + r * (cell + gap);
            if (claimedBits & bit) {
                img.fillRect(cx, cy, cell, cell, pr, pg, pb);
            } else if (visMask & bit) {
                img.fillRect(cx, cy, cell, cell, pr / 3, pg / 3, pb / 3);
            } else {
                img.fillRect(cx, cy, cell, cell, 32, 36, 44);
            }
            bitIdx--;
        }
    }
}

inline ImageRGB renderInspectHudCard(int px, int py, const PixelInspectData& d, const std::string& sceneLabel) {
    int n = std::max(0, std::min(16, static_cast<int>(d.numSamples)));
    int K = std::max(1, std::min(32, static_cast<int>(d.activeK)));

    const int sliceCellW = 11;
    const int sliceGapX = 1;
    const int sliceStepX = sliceCellW + sliceGapX;
    const int sliceCellH = (K <= 10) ? 9 : ((K <= 20) ? 6 : 5);
    const int sliceGapY = 1;
    const int sliceStepY = sliceCellH + sliceGapY;

    const int frontGridH = 118;
    const int stackH = 18 + K * sliceStepY + 8;
    const int topAreaH = std::max(frontGridH, stackH);

    const int rowH = 22;
    const int W = 548;
    const int H = std::min(680, 44 + topAreaH + 10 + std::max(1, n) * rowH + 10);

    ImageRGB img;
    img.allocate(W, H, 18, 21, 28);

    img.fillRect(0, 0, W, 1, 80, 180, 255);
    img.fillRect(0, H - 1, W, 1, 80, 180, 255);
    img.fillRect(0, 0, 1, H, 80, 180, 255);
    img.fillRect(W - 1, 0, 1, H, 80, 180, 255);

    std::ostringstream hdr;
    hdr << "PIXEL (" << px << "," << py << ") " << sceneLabel;
    drawText5x7(img, 10, 8, hdr.str(), 1, 96, 228, 255);

    std::ostringstream stats;
    stats << "SMP:" << n << " K:" << K << " (" << (K * 32) << " SLOTS) STEPS:" << d.numSteps
          << " BGW:" << std::fixed << std::setprecision(2) << d.bgWeight
          << (d.hasFullHit ? " HIT" : "") << (d.hasSecondaryEdge ? " SER" : "");
    drawText5x7(img, 10, 22, stats.str(), 1, 220, 228, 238);

    uint8_t fr = static_cast<uint8_t>(std::clamp(d.finalCol[0], 0.0f, 1.0f) * 255.0f);
    uint8_t fg = static_cast<uint8_t>(std::clamp(d.finalCol[1], 0.0f, 1.0f) * 255.0f);
    uint8_t fb = static_cast<uint8_t>(std::clamp(d.finalCol[2], 0.0f, 1.0f) * 255.0f);
    img.fillRect(W - 34, 8, 24, 24, fr, fg, fb);

    // Left: Front-most 6x6 cone coverage map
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
                    lbl = sampleLabelChar(s);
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
    std::ostringstream uLine;
    uLine << "0X" << std::hex << std::uppercase << std::setw(8) << std::setfill('0') << d.unionMask
          << std::dec << " " << popcount32(d.unionMask) << "/32";
    drawText5x7(img, 12, gy0 + 98, uLine.str(), 1, 180, 195, 215);

    // Right: K-bitmask Depth Stack Matrix (K slices vertically x 32 cone bits horizontally)
    const int sx0 = 148;
    const int sy0 = 54;
    std::ostringstream kHdr;
    kHdr << "DEPTH STACK (" << K << " K-SLICES X 32 CONE BITS)";
    drawText5x7(img, sx0, 40, kHdr.str(), 1, 150, 210, 255);

    for (int k = 0; k < K; k++) {
        int ry = sy0 + k * sliceStepY;
        if ((k % 5) == 0 || k == K - 1) {
            std::ostringstream kLbl;
            kLbl << "K" << k;
            drawText5x7(img, 122, ry, kLbl.str(), 1, 145, 160, 180);
        }
        for (int b = 0; b < 32; b++) {
            uint32_t bit = 1u << (31 - b);
            int rx = sx0 + b * sliceStepX;
            int owner = findSliceBitOwner(d, n, k, bit);
            if (owner >= 0) {
                uint8_t cr, cg, cb;
                getSamplePaletteRGB(owner, cr, cg, cb);
                img.fillRect(rx, ry, sliceCellW, sliceCellH, cr, cg, cb);
            } else {
                img.fillRect(rx, ry, sliceCellW, sliceCellH, 32, 36, 45);
            }
        }
    }

    // Bottom: Per-sample rows with individual 6x6 cone mask miniature
    int y = gy0 + topAreaH + 8;
    img.fillRect(10, y - 5, W - 20, 1, 48, 58, 74);

    for (int i = 0; i < n && (y + rowH) <= H - 4; i++) {
        const auto& s = d.samples[i];
        uint8_t pr, pg, pb;
        getSamplePaletteRGB(i, pr, pg, pb);

        img.fillRect(10, y + 2, 7, 16, pr, pg, pb);

        uint8_t sr = static_cast<uint8_t>(std::clamp(s.col_r, 0.0f, 1.0f) * 255.0f);
        uint8_t sg = static_cast<uint8_t>(std::clamp(s.col_g, 0.0f, 1.0f) * 255.0f);
        uint8_t sb = static_cast<uint8_t>(std::clamp(s.col_b, 0.0f, 1.0f) * 255.0f);
        img.fillRect(19, y + 2, 9, 16, sr, sg, sb);

        // Mini 6x6 icon (2px cell + 1px gap = 17x17 px) showing sample's claimed (bright) & vis (dim) cone mask
        drawMiniConeGrid(img, 32, y + 1, 2, 1, s.visMask, s.claimedBits, pr, pg, pb);

        int totalSliceBits = 0;
        for (int k = 0; k < K; k++) {
            totalSliceBits += popcount32(s.kMasks[k]);
        }

        std::ostringstream row;
        row << "S" << sampleLabelChar(i) << " " << inspectMaterialName(s.id)
            << " A=" << std::fixed << std::setprecision(2) << s.alpha
            << " W=" << std::setprecision(3) << s.weight
            << " BITS=" << totalSliceBits << "/" << (K * 32)
            << " (" << popcount32(s.claimedBits) << "X" << s.claimedSlots << "S)";
        drawText5x7(img, 55, y + 6, row.str(), 1, 232, 236, 244);
        y += rowH;
    }

    return img;
}
