# C++ Direct GLFW Renderer & Benchmark for CTSS + SER

This is a standalone, lightweight native C++17 implementation of **Cone-Traced Supersampling (CTSS)**, **Subpixel Edge Reconstruction (SER)**, and **Multi-Layer K-Bitmasks Order-Independent Transparency** (synced with `origin/feat/transparency`) using **GLFW 3.4** and **OpenGL 4.3 Core Profile**.

It eliminates Unity engine overhead for GPU-side performance profiling and research comparisons.

---

## Building

Prerequisites on Linux (Arch/Omarchy):
* `g++` / `clang++` (C++17)
* `mesa` / OpenGL libraries (`libGL`)
* `wayland-scanner` and X11 development headers (all standard on Omarchy)

To build:
```bash
make
```
This automatically compiles the vendored GLFW 3.4 static library (`build/libglfw3.a`) with native Wayland and X11 support, and produces `bin/ctss_glfw`.

---

## Usage

### 1. Interactive Mode
Run the application with an interactive window:
```bash
./bin/ctss_glfw
# or:
make run
```

#### Controls:
* **Left Mouse Drag**: Orbit camera around the scene
* **Arrow Keys (`↑ ↓ ← →`)**: Smooth camera orbit (hold **Shift** for 2× speed)
* **`+` / `-`**: Adjust keyboard camera sensitivity (`0.05` – `2.50`)
* **Keys `1` – `6`**: Switch scene:
  * `1`: Primitives showcase (spheres, boxes, tori, cones, pyramids)
  * `2`: Transparency (Base) — non-intersecting Amber box & Cyan sphere
  * `3`: Sponza atrium
  * `4`: Procedural grid box city
  * `5`: Transparency Layers (2 overlapping glass layers, `K=4`)
  * `6`: Transparency Row (3 overlapping glass layers: Amber, Cyan, Magenta, `K=6`)
* **Key `N`**: Switch to Scene 7 (`Transparency 9 Layers`: 9 overlapping glass layers `ID 101..109` via bitmask SDF tracking)
* **Keys `7`/`J`, `8`/`K`, `9`/`L`**: Toggle individual glass layers (1: Amber, 2: Cyan, 3: Magenta) in Scene 6
* **Key `0`**: Toggle all 3 glass layers on/off simultaneously
* **Key `C`**: Toggle Cone-Traced Supersampling (CTSS) vs. standard Sphere Tracing
* **Key `E`**: Toggle Subpixel Edge Reconstruction (SER)
* **Key `T`**: Toggle K-Bitmasks Transparency
* **Key `F1`**: Toggle Fix 1 (per-bit `remaining` spillover across `k_masks`)
* **Key `F2`**: Toggle Fix 2 (raymarch `continue` after transparent jump + `hardHitEntry` ID guard)
* **Key `F3`**: Toggle Inverse-SDF Precision-Convergence Pass-Through (inverted interior traversal)
* **Key `A`**: Cycle SSAA factor ($1\times1$, $2\times2$, $3\times3$, $4\times4$)
* **Key `V` / `Shift+V`**: Cycle 16:9 render resolution (`360p`, `540p`, `720p`, `900p`, `1080p`, `1440p`, `4K`)
* **Spacebar**: Toggle camera auto-spin
* **Key `R`**: Reset camera angle
* **Key `S`**: Save current frame as a `.ppm` screenshot
* **Key `H`**: Save a high-quality `.ppm` screenshot (small steps $\le 0.01$ / $1\times$ cone radius and 16384 max steps, without affecting real-time rendering)
* **Key `B`**: Run the GPU benchmark suite on the current scene
* **ESC / Q**: Quit

The window title bar displays real-time GPU time in milliseconds (via hardware timer queries) and equivalent FPS.

---

### 2. Headless Mode & Single-Frame Screenshots
Render without opening a visible window (ideal for servers or quick captures):
```bash
# Capture Scene 5 (2-Layer Transparency) at 1280x720:
./bin/ctss_glfw --headless --scene 5 --screenshot layers.ppm

# Capture Scene 6 (3-Layer Row) with only Amber (1) and Magenta (3) enabled:
./bin/ctss_glfw --headless --scene 6 --layers 101 --screenshot row_101.ppm

# Capture a high-quality screenshot with small steps (<= 0.01 / 1x cone) at 1080p:
./bin/ctss_glfw --headless --scene 6 --res 1080p --hq-screenshot row_hq_1080p.ppm
```

---

### 3. GPU Benchmarking Suite
To run hardware-timed benchmarks (`GL_TIME_ELAPSED` queries):
```bash
# Benchmark Scene 6 with 10 sample frames (lower frame count recommended for integrated GPUs):
./bin/ctss_glfw --benchmark --headless --scene 6 --frames 10 --csv bench_results.csv
```

Configurations evaluated:
1. **Sphere Tracing (1spp)**: Classical raymarching baseline
2. **CTSS Only (1spp)**: Cone-traced supersampling with 32-bit visibility masks
3. **CTSS + SER (1spp)**: Full algorithm with subpixel plane-plane edge resolve
4. **CTSS + SER + K-Bitmask (1spp)**: Multi-layer order-independent transparency (Scenes 2, 5, 6)
5. **SSAA 2x2 (4spp)**: 4× brute-force supersampling
6. **SSAA 4x4 (16spp)**: 16× brute-force supersampling reference
