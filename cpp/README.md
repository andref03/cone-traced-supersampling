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
* **Key `F1` / `F2` / `F3`**: Legacy toggles (bitmask spillover / raymarch jump continue / inverse-SDF)
* **Key `M`**: Cycle traversal strategy (`SingleSkip` $\rightarrow$ `Jump0.18` $\rightarrow$ `SkipMask` $\rightarrow$ `InverseSDF` $\rightarrow$ `SkipBorder`)
* **Key `P`**: Cycle bitmask accumulation strategy (`Break` $\rightarrow$ `Spillover` $\rightarrow$ `DynMult`)
* **Key `O`**: Cycle shadow & AO strategy (`Opaque` $\rightarrow$ `Scalar` $\rightarrow$ `Colored`)
* **Key `X`**: Cycle curated comparison presets interactively
* **Key `G`**: Capture labeled side-by-side comparison `.ppm` grid + `properties_summary.txt`
* **Key `A`**: Cycle SSAA factor ($1\times1$, $2\times2$, $3\times3$, $4\times4$)
* **Key `V` / `Shift+V`**: Cycle 16:9 render resolution (`360p`, `540p`, `720p`, `900p`, `1080p`, `1440p`, `4K`)
* **Spacebar**: Toggle camera auto-spin
* **Key `R`**: Reset camera angle
* **Key `S`**: Save current frame as a `.ppm` screenshot
* **Key `H`**: Save a high-quality `.ppm` screenshot (small steps $\le 0.01$ / $1\times$ cone radius and 16384 max steps, without affecting real-time rendering)
* **Key `B`**: Run the isolated GPU benchmark suite on the current scene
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

# Capture labeled side-by-side comparison screenshots + composite grid:
./bin/ctss_glfw --headless --scene 7 --frames 5 --compare-screenshots /tmp/cmp_s7

# Capture a high-quality screenshot with small steps (<= 0.01 / 1x cone) at 1080p:
./bin/ctss_glfw --headless --scene 6 --res 1080p --hq-screenshot row_hq_1080p.ppm
```

---

### 3. Isolated GPU Benchmarking Suite
To run hardware-timed benchmarks (`GL_TIME_ELAPSED` queries), each configuration compiles its own **isolated `#define`-specialized GLSL program** (`CTSS_ISOLATED_VARIANT=1`) by default (`--isolated 1`):
```bash
# Benchmark Scene 6 with 10 sample frames (lower frame count recommended for integrated GPUs):
./bin/ctss_glfw --benchmark --headless --scene 6 --frames 10 --csv bench_results.csv
```

Configurations evaluated (`3 x X` matrix, with Shadows locked to `SHADOW_TRANSLUCENT_COLOR` across all transparency variants):
1. **Row 0 (Baselines)**: **SphereTrace (1spp)** / **CTSS Only (1spp)** / **CTSS+SER (1spp)**
2. **Row 1 (`SingleSkip`)**: `Break` / `Spillover` / `DynMult`
3. **Row 2 (`Jump0.18`)**: `Break` / `Spillover` / `DynMult`
4. **Row 3 (`SkipMask`)**: `Break` / `Spillover` / `DynMult`
5. **Row 4 (`Skip+Border`)**: `Break` / `Spillover` / `DynMult` (`SkipMask` + `h.x <= eps` border convergence)
6. **Row 5 (`InvSDF`)**: `Break` / `Spillover` / `DynMult`
7. **Row 6 (SSAA References)**: **SSAA 2x2 (4spp)** / **SSAA 4x4 (16spp)**
