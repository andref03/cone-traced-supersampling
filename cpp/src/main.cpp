#include "gl_loader.hpp"
#include "comparison_utils.hpp"
#include "pixel_inspector.hpp"

#include <algorithm>
#include <array>
#include <cctype>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <iomanip>
#include <iostream>
#include <numeric>
#include <sstream>
#include <string>
#include <unordered_map>
#include <vector>

struct BenchmarkStats {
    std::string id;
    std::string name;
    int scene_id;
    bool use_ctss;
    bool use_ser;
    bool use_transp;
    int traversal_mode;
    int bitmask_mode;
    int shadow_mode;
    int aa_factor;
    int k_depth;
    bool isolated;
    double mean_ms;
    double median_ms;
    double min_ms;
    double max_ms;
    double p95_ms;
    double p99_ms;
    double fps;
};

struct SceneUniforms {
    GLint loc_res = -1;
    GLint loc_mouse = -1;
    GLint loc_time = -1;
    GLint loc_aa = -1;
    GLint loc_ctss = -1;
    GLint loc_ser = -1;
    GLint loc_transp = -1;
    GLint loc_transp_k = -1;
    GLint loc_alpha1 = -1;
    GLint loc_alpha2 = -1;
    GLint loc_alpha3 = -1;
    GLint loc_show1 = -1;
    GLint loc_show2 = -1;
    GLint loc_show3 = -1;
    GLint loc_steps = -1;
    GLint loc_cam_static = -1;
    GLint loc_hq = -1;
    GLint loc_fix1 = -1;
    GLint loc_fix2 = -1;
    GLint loc_inv_march = -1;
    GLint loc_trav = -1;
    GLint loc_bitmask = -1;
    GLint loc_shadow = -1;
    GLint loc_zero = -1;
    GLint loc_inspect_pixel = -1;
};

struct CachedProgram {
    GLuint prog = 0;
    SceneUniforms uniforms;
};

struct ResolutionPreset {
    int width;
    int height;
    const char* label;
};

static constexpr ResolutionPreset RES_PRESETS_16_9[] = {
    {  640,  360, "360p"  },
    {  960,  540, "540p"  },
    { 1280,  720, "720p"  },
    { 1600,  900, "900p"  },
    { 1920, 1080, "1080p" },
    { 2560, 1440, "1440p" },
    { 3840, 2160, "4K"    },
};
static constexpr int NUM_RES_PRESETS = sizeof(RES_PRESETS_16_9) / sizeof(RES_PRESETS_16_9[0]);

class CTSSApp {
public:
    static constexpr int SCENE_PRIMITIVES          = 1;
    static constexpr int SCENE_TRANSPARENCY        = 2;
    static constexpr int SCENE_SPONZA              = 3;
    static constexpr int SCENE_GRID_BOX            = 4;
    static constexpr int SCENE_TRANSPARENCY_LAYERS = 5;
    static constexpr int SCENE_TRANSPARENCY_ROW    = 6;
    static constexpr int SCENE_TRANSPARENCY_9LAYERS= 7;
    static constexpr int NUM_SCENES                = 7;

    int width = 1280;
    int height = 720;
    int fb_width = 1280;
    int fb_height = 720;
    int render_width = 1280;
    int render_height = 720;
    int res_preset_idx = 2; // 1280x720 (720p)

    bool headless = false;
    bool run_benchmark_on_start = false;
    bool benchmark_all_scenes = false;
    int benchmark_frames = 50;
    std::string csv_output;
    std::string screenshot_output;
    std::string hq_screenshot_output;
    std::string compare_screenshots_dir;
    bool inspect_on_start = false;
    int cli_inspect_x = 640;
    int cli_inspect_y = 360;
    std::string inspect_out_ppm;
    bool pending_inspect = false;
    int inspect_px = 0;
    int inspect_py = 0;
    bool has_inspect_hud = false;
    bool inspect_mode = false;
    bool pending_screenshot = false;
    bool pending_hq_screenshot = false;
    bool pending_compare_screenshots = false;
    bool isolated_benchmarks = true;

    // Render state
    int current_scene = SCENE_PRIMITIVES;
    int aa_factor = 1; // 1: 1spp, 2: 4spp, 3: 9spp, 4: 16spp
    bool use_ctss = true;
    bool use_ser = true;
    bool use_transparency = false;
    bool camera_static = true;
    int transparency_k = 4;
    float alpha1 = 0.45f; // ID 101 Cyan
    float alpha2 = 0.55f; // ID 102 Amber
    float alpha3 = 0.30f; // ID 103 Magenta
    bool show_trans_1 = true;
    bool show_trans_2 = true;
    bool show_trans_3 = true;
    int max_steps = 2048;
    bool hq_screenshot = false;
    bool fix_bitmask_spillover = true;
    bool fix_raymarch_jump = true;
    bool inverse_trans_march = true;
    int traversal_mode = TRAVERSAL_INVERSE_SDF;
    int bitmask_mode = BITMASK_DYNAMIC_MULT;
    int shadow_mode = SHADOW_TRANSLUCENT_COLOR;
    int preset_cursor = 0;

    // CLI override tracking (preserves explicit flags on initial scene)
    bool cli_transp_set = false;
    bool cli_k_set = false;
    bool cli_trav_set = false;
    bool cli_bitmask_set = false;
    bool cli_shadow_set = false;

    // Mouse / keyboard camera orbit (matches Controller.cs)
    float mouse_x = 0.0f;
    float mouse_y = 0.0f;
    float camera_move_speed = 0.6f;
    bool mouse_dragging = false;

private:
    GLFWwindow* window = nullptr;
    GLuint vao = 0;
    GLuint fbo = 0;
    GLuint fbo_tex = 0;
    GLuint inspect_ssbo = 0;
    GLuint inspect_hud_fbo = 0;
    GLuint inspect_hud_tex = 0;
    int inspect_hud_w = 0;
    int inspect_hud_h = 0;
    std::array<GLuint, 2> timer_queries = {0, 0};
    int query_idx = 0;
    bool query_primed = false;

    GLuint vert_shader = 0;
    std::string frag_src_base;
    std::unordered_map<std::string, CachedProgram> program_cache;

public:
    CTSSApp() = default;

    ~CTSSApp() {
        if (window) {
            if (timer_queries[0]) glDeleteQueries(2, timer_queries.data());
            if (inspect_ssbo) glDeleteBuffers(1, &inspect_ssbo);
            if (inspect_hud_tex) glDeleteTextures(1, &inspect_hud_tex);
            if (inspect_hud_fbo) glDeleteFramebuffers(1, &inspect_hud_fbo);
            if (fbo_tex) glDeleteTextures(1, &fbo_tex);
            if (fbo) glDeleteFramebuffers(1, &fbo);
            if (vao) glDeleteVertexArrays(1, &vao);
            if (vert_shader) glDeleteShader(vert_shader);
            for (auto& kv : program_cache) {
                if (kv.second.prog) glDeleteProgram(kv.second.prog);
            }
            glfwDestroyWindow(window);
        }
        glfwTerminate();
    }

    void applySceneDefaults(int sceneId, bool respectCliOverrides = false) {
        int saved_k = transparency_k;
        bool saved_transp = use_transparency;

        switch (sceneId) {
            case SCENE_TRANSPARENCY:
                use_transparency = true;
                transparency_k = 4;
                alpha1 = 0.45f;
                alpha2 = 0.55f;
                break;
            case SCENE_TRANSPARENCY_LAYERS:
                use_transparency = true;
                transparency_k = 4;
                alpha1 = 0.35f;
                alpha2 = 0.35f;
                break;
            case SCENE_TRANSPARENCY_ROW:
                use_transparency = true;
                transparency_k = 6;
                alpha1 = 0.30f;
                alpha2 = 0.30f;
                alpha3 = 0.30f;
                break;
            case SCENE_TRANSPARENCY_9LAYERS:
                use_transparency = true;
                transparency_k = 8;
                break;
            default:
                use_transparency = false;
                break;
        }

        if (respectCliOverrides) {
            if (cli_transp_set) use_transparency = saved_transp;
            if (cli_k_set) transparency_k = saved_k;
        }
        if (!respectCliOverrides || !cli_shadow_set) {
            shadow_mode = use_transparency ? SHADOW_TRANSLUCENT_COLOR : SHADOW_OPAQUE;
        }
    }

    bool init() {
        glfwSetErrorCallback([](int err, const char* desc) {
            std::cerr << "GLFW Error (" << err << "): " << desc << std::endl;
        });

        if (!glfwInit()) {
            std::cerr << "Failed to initialize GLFW.\n";
            return false;
        }

        glfwWindowHint(GLFW_CONTEXT_VERSION_MAJOR, 4);
        glfwWindowHint(GLFW_CONTEXT_VERSION_MINOR, 3);
        glfwWindowHint(GLFW_OPENGL_PROFILE, GLFW_OPENGL_CORE_PROFILE);
        glfwWindowHint(GLFW_VISIBLE, headless ? GLFW_FALSE : GLFW_TRUE);

        window = glfwCreateWindow(
            width, height,
            "Cone-Traced Supersampling (CTSS + SER) - GLFW/OpenGL",
            nullptr, nullptr
        );
        if (!window) {
            std::cerr << "Failed to create GLFW window.\n";
            return false;
        }

        glfwMakeContextCurrent(window);
        glfwSwapInterval(0); // Uncapped for accurate GPU timing

        if (!loadGLFunctions()) {
            std::cerr << "Failed to load OpenGL 4.3 functions via glfwGetProcAddress.\n";
            return false;
        }

        std::cout << "OpenGL Renderer: " << glGetString(GL_RENDERER) << "\n"
                  << "OpenGL Version:  " << glGetString(GL_VERSION) << "\n"
                  << "GLSL Version:    " << glGetString(GL_SHADING_LANGUAGE_VERSION) << "\n";

        glfwSetWindowUserPointer(window, this);
        setupCallbacks();

        if (!headless) {
            glfwGetFramebufferSize(window, &fb_width, &fb_height);
        } else {
            fb_width = render_width;
            fb_height = render_height;
        }
        if (!createOffscreenFBO()) {
            return false;
        }

        glGenVertexArrays(1, &vao);
        glGenQueries(2, timer_queries.data());

        if (!prepareShaderPipeline("shaders/fullscreen.vert", "shaders/ctss.frag")) {
            return false;
        }

        applySceneDefaults(current_scene, true);
        if (!ensureSceneLoaded(current_scene)) {
            return false;
        }

        return true;
    }

    void run() {
        if (!hq_screenshot_output.empty()) {
            glBindFramebuffer(GL_FRAMEBUFFER, fbo);
            glViewport(0, 0, render_width, render_height);
            captureHighQualityScreenshot(hq_screenshot_output, 0.0f);
            if (headless && screenshot_output.empty() && !run_benchmark_on_start && compare_screenshots_dir.empty()) return;
        }

        if (!screenshot_output.empty()) {
            glBindFramebuffer(GL_FRAMEBUFFER, fbo);
            glViewport(0, 0, render_width, render_height);
            renderFrameSync(0.0f);
            saveScreenshotPPM(screenshot_output);
            if (headless && !run_benchmark_on_start && compare_screenshots_dir.empty()) return;
        }

        if (!compare_screenshots_dir.empty()) {
            runComparisonCapture(compare_screenshots_dir, 0.0f);
            if (headless && !run_benchmark_on_start && !inspect_on_start) return;
        }

        if (inspect_on_start) {
            glBindFramebuffer(GL_FRAMEBUFFER, fbo);
            glViewport(0, 0, render_width, render_height);
            inspectPixel(cli_inspect_x, cli_inspect_y, 0.0f);
            if (headless && !run_benchmark_on_start) return;
        }

        if (run_benchmark_on_start) {
            runBenchmarkSuite();
            if (headless) return;
        }

        printInteractiveHelp();

        auto start_time = std::chrono::high_resolution_clock::now();
        auto prev_frame_time = start_time;
        auto last_title_update = start_time;
        int frame_count = 0;
        double accumulated_gpu_ms = 0.0;

        while (!glfwWindowShouldClose(window)) {
            glfwPollEvents();

            auto now = std::chrono::high_resolution_clock::now();
            float dt = std::chrono::duration<float>(now - prev_frame_time).count();
            prev_frame_time = now;
            float time_sec = std::chrono::duration<float>(now - start_time).count();

            updateCameraFromKeyboard(dt);

            glBindFramebuffer(GL_FRAMEBUFFER, fbo);
            glViewport(0, 0, render_width, render_height);

            if (pending_hq_screenshot) {
                pending_hq_screenshot = false;
                auto sec = std::chrono::duration_cast<std::chrono::seconds>(
                    std::chrono::system_clock::now().time_since_epoch()).count();
                captureHighQualityScreenshot("hq-screenshot-" + std::to_string(sec) + ".ppm", time_sec);
            }

            if (pending_screenshot) {
                pending_screenshot = false;
                renderFrameSync(time_sec);
                auto sec = std::chrono::duration_cast<std::chrono::seconds>(
                    std::chrono::system_clock::now().time_since_epoch()).count();
                saveScreenshotPPM("screenshot-" + std::to_string(sec) + ".ppm");
                query_primed = false;
            }

            if (pending_compare_screenshots) {
                pending_compare_screenshots = false;
                auto sec = std::chrono::duration_cast<std::chrono::seconds>(
                    std::chrono::system_clock::now().time_since_epoch()).count();
                runComparisonCapture("compare-" + std::to_string(sec), time_sec);
                query_primed = false;
            }

            if (pending_inspect) {
                pending_inspect = false;
                inspectPixel(inspect_px, inspect_py, time_sec);
                query_primed = false;
            }

            double gpu_ms = renderFramePipelined(time_sec);
            blitToWindow();
            glfwSwapBuffers(window);

            if (gpu_ms >= 0.0) {
                frame_count++;
                accumulated_gpu_ms += gpu_ms;
            }

            double elapsed = std::chrono::duration<double>(now - last_title_update).count();
            if (elapsed >= 0.5 && frame_count > 0) {
                double avg_gpu = accumulated_gpu_ms / frame_count;
                double wall_fps = static_cast<double>(frame_count) / elapsed;
                updateWindowTitle(avg_gpu, wall_fps);
                frame_count = 0;
                accumulated_gpu_ms = 0.0;
                last_title_update = now;
            }
        }
    }

private:
    bool createOffscreenFBO() {
        glGenFramebuffers(1, &fbo);
        glBindFramebuffer(GL_FRAMEBUFFER, fbo);

        glGenTextures(1, &fbo_tex);
        glBindTexture(GL_TEXTURE_2D, fbo_tex);
        glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA8, render_width, render_height, 0, GL_RGBA, GL_UNSIGNED_BYTE, nullptr);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
        glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, fbo_tex, 0);

        if (glCheckFramebufferStatus(GL_FRAMEBUFFER) != GL_FRAMEBUFFER_COMPLETE) {
            std::cerr << "Offscreen FBO is incomplete!\n";
            return false;
        }
        return true;
    }

    void setRenderResolution(int w, int h, const char* label = nullptr) {
        render_width = std::max(1, w);
        render_height = std::max(1, h);
        if (fbo_tex != 0) {
            glBindTexture(GL_TEXTURE_2D, fbo_tex);
            glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA8, render_width, render_height, 0, GL_RGBA, GL_UNSIGNED_BYTE, nullptr);
        }
        query_primed = false;
        std::cout << "Resolution: " << render_width << "x" << render_height;
        if (label) std::cout << " (" << label << ", 16:9)";
        std::cout << "\n";
    }

    void blitToWindow() {
        glBindFramebuffer(GL_READ_FRAMEBUFFER, fbo);
        glBindFramebuffer(GL_DRAW_FRAMEBUFFER, 0);
        glViewport(0, 0, fb_width, fb_height);
        glClearColor(0.0f, 0.0f, 0.0f, 1.0f);
        glClear(GL_COLOR_BUFFER_BIT);

        float targetAspect = static_cast<float>(render_width) / static_cast<float>(render_height);
        float winAspect = static_cast<float>(fb_width) / static_cast<float>(std::max(1, fb_height));
        int dstX = 0, dstY = 0, dstW = fb_width, dstH = fb_height;
        if (winAspect > targetAspect) {
            dstW = static_cast<int>(std::round(fb_height * targetAspect));
            dstX = (fb_width - dstW) / 2;
        } else {
            dstH = static_cast<int>(std::round(fb_width / targetAspect));
            dstY = (fb_height - dstH) / 2;
        }

        glBlitFramebuffer(
            0, 0, render_width, render_height,
            dstX, dstY, dstX + dstW, dstY + dstH,
            GL_COLOR_BUFFER_BIT, GL_LINEAR
        );

        if (has_inspect_hud && inspect_hud_fbo != 0 && dstW > 0 && dstH > 0) {
            int cx = dstX + static_cast<int>(std::round((inspect_px + 0.5) * dstW / render_width));
            int cy = dstY + static_cast<int>(std::round((inspect_py + 0.5) * dstH / render_height));
            glEnable(GL_SCISSOR_TEST);
            glClearColor(1.0f, 0.92f, 0.1f, 1.0f);
            glScissor(std::max(0, cx - 8), std::max(0, cy - 1), 17, 2);
            glClear(GL_COLOR_BUFFER_BIT);
            glScissor(std::max(0, cx - 1), std::max(0, cy - 8), 2, 17);
            glClear(GL_COLOR_BUFFER_BIT);
            glDisable(GL_SCISSOR_TEST);

            int hudDstW = std::min(inspect_hud_w, fb_width - 16);
            int hudDstH = std::min(inspect_hud_h, fb_height - 16);
            if (hudDstW > 0 && hudDstH > 0) {
                int hx1 = fb_width - 8;
                int hx0 = hx1 - hudDstW;
                int hy1 = fb_height - 8;
                int hy0 = hy1 - hudDstH;
                glBindFramebuffer(GL_READ_FRAMEBUFFER, inspect_hud_fbo);
                glBindFramebuffer(GL_DRAW_FRAMEBUFFER, 0);
                glBlitFramebuffer(
                    0, 0, inspect_hud_w, inspect_hud_h,
                    hx0, hy0, hx1, hy1,
                    GL_COLOR_BUFFER_BIT, GL_NEAREST
                );
            }
        }
    }

    void mapWindowCursorToRenderPixel(double xpos, double ypos, int& outPx, int& outPy) const {
        double sx = static_cast<double>(fb_width) / std::max(1, width);
        double sy = static_cast<double>(fb_height) / std::max(1, height);
        double fbX = xpos * sx;
        double fbY = static_cast<double>(fb_height) - 1.0 - ypos * sy;

        float targetAspect = static_cast<float>(render_width) / static_cast<float>(render_height);
        float winAspect = static_cast<float>(fb_width) / static_cast<float>(std::max(1, fb_height));
        int dstX = 0, dstY = 0, dstW = fb_width, dstH = fb_height;
        if (winAspect > targetAspect) {
            dstW = static_cast<int>(std::round(fb_height * targetAspect));
            dstX = (fb_width - dstW) / 2;
        } else {
            dstH = static_cast<int>(std::round(fb_width / targetAspect));
            dstY = (fb_height - dstH) / 2;
        }

        outPx = std::clamp(static_cast<int>(std::floor((fbX - dstX) * render_width / std::max(1, dstW))), 0, render_width - 1);
        outPy = std::clamp(static_cast<int>(std::floor((fbY - dstY) * render_height / std::max(1, dstH))), 0, render_height - 1);
    }

    void updateCameraFromKeyboard(float dt) {
        float speed = camera_move_speed;
        if (glfwGetKey(window, GLFW_KEY_LEFT_SHIFT) == GLFW_PRESS ||
            glfwGetKey(window, GLFW_KEY_RIGHT_SHIFT) == GLFW_PRESS) {
            speed *= 2.0f;
        }

        bool moved = false;
        if (glfwGetKey(window, GLFW_KEY_LEFT) == GLFW_PRESS) {
            mouse_x += speed * dt;
            moved = true;
        }
        if (glfwGetKey(window, GLFW_KEY_RIGHT) == GLFW_PRESS) {
            mouse_x -= speed * dt;
            moved = true;
        }
        if (glfwGetKey(window, GLFW_KEY_UP) == GLFW_PRESS) {
            mouse_y += speed * dt;
            moved = true;
        }
        if (glfwGetKey(window, GLFW_KEY_DOWN) == GLFW_PRESS) {
            mouse_y -= speed * dt;
            moved = true;
        }

        if (moved) {
            mouse_y = std::clamp(mouse_y, -0.3f, 1.25f);
        }
    }

    void switchScene(int sceneId) {
        current_scene = std::clamp(sceneId, 1, NUM_SCENES);
        applySceneDefaults(current_scene, false);
        ensureSceneLoaded(current_scene);
        std::cout << "Scene: " << current_scene << ". " << sceneName(current_scene)
                  << " (Transparency: " << (use_transparency ? "ON" : "OFF")
                  << ", K=" << transparency_k << ")\n";
    }

    void setupCallbacks() {
        glfwSetFramebufferSizeCallback(window, [](GLFWwindow* win, int w, int h) {
            auto* app = static_cast<CTSSApp*>(glfwGetWindowUserPointer(win));
            if (w > 0 && h > 0 && !app->headless) {
                app->fb_width = w;
                app->fb_height = h;
                glViewport(0, 0, w, h);
            }
        });

        glfwSetWindowSizeCallback(window, [](GLFWwindow* win, int w, int h) {
            auto* app = static_cast<CTSSApp*>(glfwGetWindowUserPointer(win));
            if (w > 0 && h > 0) {
                app->width = w;
                app->height = h;
            }
        });

        glfwSetMouseButtonCallback(window, [](GLFWwindow* win, int button, int action, int mods) {
            auto* app = static_cast<CTSSApp*>(glfwGetWindowUserPointer(win));
            bool ctrl = (mods & GLFW_MOD_CONTROL) != 0;
            if (button == GLFW_MOUSE_BUTTON_RIGHT && action == GLFW_PRESS) {
                double xpos = 0.0, ypos = 0.0;
                glfwGetCursorPos(win, &xpos, &ypos);
                app->mapWindowCursorToRenderPixel(xpos, ypos, app->inspect_px, app->inspect_py);
                app->pending_inspect = true;
                return;
            }
            if (button == GLFW_MOUSE_BUTTON_LEFT && action == GLFW_PRESS && (app->inspect_mode || ctrl)) {
                double xpos = 0.0, ypos = 0.0;
                glfwGetCursorPos(win, &xpos, &ypos);
                app->mapWindowCursorToRenderPixel(xpos, ypos, app->inspect_px, app->inspect_py);
                app->pending_inspect = true;
                return;
            }
            if (button == GLFW_MOUSE_BUTTON_LEFT) {
                app->mouse_dragging = (action == GLFW_PRESS) && !app->inspect_mode && !ctrl;
            }
        });

        glfwSetCursorPosCallback(window, [](GLFWwindow* win, double xpos, double ypos) {
            auto* app = static_cast<CTSSApp*>(glfwGetWindowUserPointer(win));
            if (app->mouse_dragging && app->width > 0 && app->height > 0) {
                app->mouse_x = 1.0f - static_cast<float>(xpos) / static_cast<float>(app->width);
                app->mouse_y = 1.0f - static_cast<float>(ypos) / static_cast<float>(app->height);
            }
        });

        glfwSetKeyCallback(window, [](GLFWwindow* win, int key, int /*scancode*/, int action, int mods) {
            if (action != GLFW_PRESS) return;
            auto* app = static_cast<CTSSApp*>(glfwGetWindowUserPointer(win));

            switch (key) {
                case GLFW_KEY_ESCAPE:
                    if (app->has_inspect_hud || app->inspect_mode) {
                        app->has_inspect_hud = false;
                        app->inspect_mode = false;
                    } else {
                        glfwSetWindowShouldClose(win, GLFW_TRUE);
                    }
                    break;
                case GLFW_KEY_Q:
                    glfwSetWindowShouldClose(win, GLFW_TRUE);
                    break;
                case GLFW_KEY_I:
                    app->inspect_mode = !app->inspect_mode;
                    std::cout << "Inspect Mode: " << (app->inspect_mode ? "ON (Left-Click pixel)" : "OFF (Right-Click / Ctrl+Click still inspects)") << "\n";
                    break;
                case GLFW_KEY_1: app->switchScene(SCENE_PRIMITIVES); break;
                case GLFW_KEY_2: app->switchScene(SCENE_TRANSPARENCY); break;
                case GLFW_KEY_3: app->switchScene(SCENE_SPONZA); break;
                case GLFW_KEY_4: app->switchScene(SCENE_GRID_BOX); break;
                case GLFW_KEY_5: app->switchScene(SCENE_TRANSPARENCY_LAYERS); break;
                case GLFW_KEY_6: app->switchScene(SCENE_TRANSPARENCY_ROW); break;
                case GLFW_KEY_N: app->switchScene(SCENE_TRANSPARENCY_9LAYERS); break;

                case GLFW_KEY_7:
                case GLFW_KEY_J:
                    app->show_trans_1 = !app->show_trans_1;
                    std::cout << "Glass 1 (Amber Box): " << (app->show_trans_1 ? "Visible" : "Hidden") << "\n";
                    break;
                case GLFW_KEY_8:
                case GLFW_KEY_K:
                    app->show_trans_2 = !app->show_trans_2;
                    std::cout << "Glass 2 (Cyan Sphere): " << (app->show_trans_2 ? "Visible" : "Hidden") << "\n";
                    break;
                case GLFW_KEY_9:
                case GLFW_KEY_L:
                    app->show_trans_3 = !app->show_trans_3;
                    std::cout << "Glass 3 (Magenta RoundBox): " << (app->show_trans_3 ? "Visible" : "Hidden") << "\n";
                    break;
                case GLFW_KEY_0: {
                    bool anyOn = app->show_trans_1 || app->show_trans_2 || app->show_trans_3;
                    app->show_trans_1 = !anyOn;
                    app->show_trans_2 = !anyOn;
                    app->show_trans_3 = !anyOn;
                    std::cout << "All Glass Layers: " << (app->show_trans_1 ? "Visible" : "Hidden") << "\n";
                    break;
                }

                case GLFW_KEY_EQUAL:
                case GLFW_KEY_KP_ADD:
                    app->camera_move_speed = std::min(2.5f, app->camera_move_speed + 0.1f);
                    std::cout << "Camera speed: " << std::fixed << std::setprecision(2) << app->camera_move_speed << "\n";
                    break;
                case GLFW_KEY_MINUS:
                case GLFW_KEY_KP_SUBTRACT:
                    app->camera_move_speed = std::max(0.05f, app->camera_move_speed - 0.1f);
                    std::cout << "Camera speed: " << std::fixed << std::setprecision(2) << app->camera_move_speed << "\n";
                    break;

                case GLFW_KEY_C:
                    app->use_ctss = !app->use_ctss;
                    std::cout << "CTSS: " << (app->use_ctss ? "ON" : "OFF (Sphere Tracing)") << "\n";
                    break;
                case GLFW_KEY_E:
                    app->use_ser = !app->use_ser;
                    std::cout << "SER:  " << (app->use_ser ? "ON" : "OFF") << "\n";
                    break;
                case GLFW_KEY_T:
                    app->use_transparency = !app->use_transparency;
                    std::cout << "Transparency (K-Bitmasks): " << (app->use_transparency ? "ON" : "OFF") << "\n";
                    break;
                case GLFW_KEY_A:
                    app->aa_factor = (app->aa_factor % 4) + 1;
                    std::cout << "SSAA: " << app->aa_factor << "x" << app->aa_factor
                              << " (" << (app->aa_factor * app->aa_factor) << " spp)\n";
                    break;
                case GLFW_KEY_V: {
                    if (mods & GLFW_MOD_SHIFT) {
                        app->res_preset_idx = (app->res_preset_idx + NUM_RES_PRESETS - 1) % NUM_RES_PRESETS;
                    } else {
                        app->res_preset_idx = (app->res_preset_idx + 1) % NUM_RES_PRESETS;
                    }
                    const auto& p = RES_PRESETS_16_9[app->res_preset_idx];
                    app->setRenderResolution(p.width, p.height, p.label);
                    break;
                }
                case GLFW_KEY_SPACE:
                    app->camera_static = !app->camera_static;
                    std::cout << "Camera Spin: " << (app->camera_static ? "OFF (Static)" : "ON") << "\n";
                    break;
                case GLFW_KEY_R:
                    app->mouse_x = 0.0f;
                    app->mouse_y = 0.0f;
                    std::cout << "Reset camera position.\n";
                    break;
                case GLFW_KEY_S:
                    app->pending_screenshot = true;
                    break;
                case GLFW_KEY_H:
                    app->pending_hq_screenshot = true;
                    break;
                case GLFW_KEY_F1:
                    app->fix_bitmask_spillover = !app->fix_bitmask_spillover;
                    app->bitmask_mode = app->fix_bitmask_spillover ? BITMASK_DYNAMIC_MULT : BITMASK_LEGACY_BREAK;
                    std::cout << "Bitmask Mode: " << bitmaskModeName(app->bitmask_mode) << "\n";
                    break;
                case GLFW_KEY_F2:
                    app->fix_raymarch_jump = !app->fix_raymarch_jump;
                    app->traversal_mode = app->fix_raymarch_jump
                        ? (app->inverse_trans_march ? TRAVERSAL_INVERSE_SDF : TRAVERSAL_SKIP_MASK)
                        : TRAVERSAL_LEGACY_JUMP;
                    std::cout << "Traversal Mode: " << traversalModeName(app->traversal_mode) << "\n";
                    break;
                case GLFW_KEY_F3:
                    app->inverse_trans_march = !app->inverse_trans_march;
                    app->traversal_mode = app->inverse_trans_march ? TRAVERSAL_INVERSE_SDF : TRAVERSAL_SKIP_MASK;
                    std::cout << "Traversal Mode: " << traversalModeName(app->traversal_mode) << "\n";
                    break;
                case GLFW_KEY_M:
                    app->traversal_mode = (app->traversal_mode + 1) % 5;
                    app->fix_raymarch_jump = (app->traversal_mode >= TRAVERSAL_SKIP_MASK);
                    app->inverse_trans_march = (app->traversal_mode == TRAVERSAL_INVERSE_SDF);
                    std::cout << "Traversal Mode: " << traversalModeName(app->traversal_mode) << "\n";
                    break;
                case GLFW_KEY_P:
                    app->bitmask_mode = (app->bitmask_mode + 1) % 3;
                    app->fix_bitmask_spillover = (app->bitmask_mode == BITMASK_DYNAMIC_MULT);
                    std::cout << "Bitmask Mode: " << bitmaskModeName(app->bitmask_mode) << "\n";
                    break;
                case GLFW_KEY_O:
                    app->shadow_mode = (app->shadow_mode + 1) % 3;
                    std::cout << "Shadow Mode: " << shadowModeName(app->shadow_mode) << "\n";
                    break;
                case GLFW_KEY_X: {
                    bool isTransp = app->isTransparencyScene(app->current_scene);
                    auto vars = buildBenchmarkVariations(isTransp, false);
                    app->preset_cursor = (app->preset_cursor + 1) % static_cast<int>(vars.size());
                    app->applyVariation(vars[app->preset_cursor]);
                    std::cout << "Preset [" << (app->preset_cursor + 1) << "/" << vars.size() << "]: "
                              << vars[app->preset_cursor].label << "\n";
                    break;
                }
                case GLFW_KEY_G:
                    app->pending_compare_screenshots = true;
                    break;
                case GLFW_KEY_B:
                    app->runBenchmarkSuite();
                    break;
            }
        });
    }

    static std::string readFile(const std::string& path) {
        std::ifstream file(path);
        if (!file.is_open()) {
            std::cerr << "Cannot open shader file: " << path << std::endl;
            return "";
        }
        std::stringstream ss;
        ss << file.rdbuf();
        return ss.str();
    }

    static bool compileShader(GLuint shader, const std::string& source, const std::string& label) {
        const char* src = source.c_str();
        glShaderSource(shader, 1, &src, nullptr);
        glCompileShader(shader);

        GLint success = 0;
        glGetShaderiv(shader, GL_COMPILE_STATUS, &success);
        if (!success) {
            GLint len = 0;
            glGetShaderiv(shader, GL_INFO_LOG_LENGTH, &len);
            std::vector<char> log(len > 0 ? len : 1);
            glGetShaderInfoLog(shader, len, nullptr, log.data());
            std::cerr << "Shader compile error (" << label << "):\n" << log.data() << std::endl;
            return false;
        }
        return true;
    }

    static std::string injectVariantDefines(const std::string& fragSrc, int sceneId,
                                            const VariationConfig* isolatedVar,
                                            bool enableInspect = false) {
        const std::string versionTag = "#version 430 core";
        size_t pos = fragSrc.find(versionTag);
        std::string defineBlock = "\n#define SCENE " + std::to_string(sceneId) + "\n";
        if (isolatedVar != nullptr) {
            defineBlock += isolatedVar->defineBlock();
        } else {
            defineBlock += "#define CTSS_ISOLATED_VARIANT 0\n";
        }
        if (enableInspect) {
            defineBlock += "#define CTSS_ENABLE_INSPECT 1\n";
        }
        if (pos != std::string::npos) {
            size_t lineEnd = fragSrc.find('\n', pos);
            if (lineEnd != std::string::npos) {
                return fragSrc.substr(0, lineEnd + 1) + defineBlock + fragSrc.substr(lineEnd + 1);
            }
        }
        return versionTag + defineBlock + fragSrc;
    }

    static bool isTransparencyScene(int sceneId) {
        return sceneId == SCENE_TRANSPARENCY || sceneId == SCENE_TRANSPARENCY_LAYERS ||
               sceneId == SCENE_TRANSPARENCY_ROW || sceneId == SCENE_TRANSPARENCY_9LAYERS;
    }

    void applyVariation(const VariationConfig& v) {
        use_ctss = v.use_ctss;
        use_ser = v.use_ser;
        use_transparency = v.use_transp;
        traversal_mode = v.traversal_mode;
        bitmask_mode = v.bitmask_mode;
        shadow_mode = v.shadow_mode;
        aa_factor = v.aa_factor;
        fix_bitmask_spillover = (v.bitmask_mode == BITMASK_DYNAMIC_MULT);
        fix_raymarch_jump = (v.traversal_mode >= TRAVERSAL_SKIP_MASK);
        inverse_trans_march = (v.traversal_mode == TRAVERSAL_INVERSE_SDF);
    }

    bool prepareShaderPipeline(const std::string& vertPath, const std::string& fragPath) {
        std::string vertSrc = readFile(vertPath);
        frag_src_base = readFile(fragPath);
        if (vertSrc.empty() || frag_src_base.empty()) return false;

        vert_shader = glCreateShader(GL_VERTEX_SHADER);
        if (!compileShader(vert_shader, vertSrc, vertPath)) {
            glDeleteShader(vert_shader);
            vert_shader = 0;
            return false;
        }
        return true;
    }

    const CachedProgram* ensureVariantLoaded(int sceneId, const VariationConfig* isolatedVar, bool enableInspect = false) {
        int s = std::clamp(sceneId, 1, NUM_SCENES);
        std::string key = (isolatedVar != nullptr)
            ? isolatedVar->cacheKey(s)
            : ("RUNTIME_S" + std::to_string(s));
        if (enableInspect) key += "_INSPECT";

        auto it = program_cache.find(key);
        if (it != program_cache.end()) {
            return &it->second;
        }

        auto t0 = std::chrono::high_resolution_clock::now();
        std::string fragSrc = injectVariantDefines(frag_src_base, s, isolatedVar, enableInspect);
        std::string label = "shaders/ctss.frag [" + key + "]";
        GLuint fragShader = glCreateShader(GL_FRAGMENT_SHADER);
        if (!compileShader(fragShader, fragSrc, label)) {
            glDeleteShader(fragShader);
            return nullptr;
        }

        GLuint prog = glCreateProgram();
        glAttachShader(prog, vert_shader);
        glAttachShader(prog, fragShader);
        glLinkProgram(prog);
        glDeleteShader(fragShader);

        GLint linked = 0;
        glGetProgramiv(prog, GL_LINK_STATUS, &linked);
        if (!linked) {
            GLint len = 0;
            glGetProgramiv(prog, GL_INFO_LOG_LENGTH, &len);
            std::vector<char> log(len > 0 ? len : 1);
            glGetProgramInfoLog(prog, len, nullptr, log.data());
            std::cerr << "Program link error (" << key << "):\n" << log.data() << std::endl;
            glDeleteProgram(prog);
            return nullptr;
        }

        CachedProgram cp;
        cp.prog = prog;
        SceneUniforms& u = cp.uniforms;
        u.loc_res        = glGetUniformLocation(prog, "u_resolution");
        u.loc_mouse      = glGetUniformLocation(prog, "u_mouse");
        u.loc_time       = glGetUniformLocation(prog, "u_time");
        u.loc_aa         = glGetUniformLocation(prog, "u_aa_factor");
        u.loc_ctss       = glGetUniformLocation(prog, "u_use_ctss");
        u.loc_ser        = glGetUniformLocation(prog, "u_use_ser");
        u.loc_transp     = glGetUniformLocation(prog, "u_use_transparency");
        u.loc_transp_k   = glGetUniformLocation(prog, "u_transparency_k");
        u.loc_alpha1     = glGetUniformLocation(prog, "u_transparent_alpha_1");
        u.loc_alpha2     = glGetUniformLocation(prog, "u_transparent_alpha_2");
        u.loc_alpha3     = glGetUniformLocation(prog, "u_transparent_alpha_3");
        u.loc_show1      = glGetUniformLocation(prog, "u_show_trans_1");
        u.loc_show2      = glGetUniformLocation(prog, "u_show_trans_2");
        u.loc_show3      = glGetUniformLocation(prog, "u_show_trans_3");
        u.loc_steps      = glGetUniformLocation(prog, "u_max_steps");
        u.loc_cam_static = glGetUniformLocation(prog, "u_camera_static");
        u.loc_hq         = glGetUniformLocation(prog, "u_hq_screenshot");
        u.loc_fix1       = glGetUniformLocation(prog, "u_fix_bitmask_spillover");
        u.loc_fix2       = glGetUniformLocation(prog, "u_fix_raymarch_jump");
        u.loc_inv_march  = glGetUniformLocation(prog, "u_inverse_trans_march");
        u.loc_trav       = glGetUniformLocation(prog, "u_traversal_mode");
        u.loc_bitmask    = glGetUniformLocation(prog, "u_bitmask_mode");
        u.loc_shadow     = glGetUniformLocation(prog, "u_shadow_mode");
        u.loc_zero       = glGetUniformLocation(prog, "u_zero");
        u.loc_inspect_pixel = glGetUniformLocation(prog, "u_inspect_pixel");

        auto t1 = std::chrono::high_resolution_clock::now();
        double ms = std::chrono::duration<double, std::milli>(t1 - t0).count();
        std::cout << "Compiled shader [" << key << "] for Scene " << s
                  << " (" << sceneName(s) << ") in "
                  << std::fixed << std::setprecision(1) << ms << " ms.\n";

        auto inserted = program_cache.emplace(key, cp);
        return &inserted.first->second;
    }

    bool ensureSceneLoaded(int sceneId) {
        return ensureVariantLoaded(sceneId, nullptr) != nullptr;
    }

    void bindSceneUniforms(float time_sec, const VariationConfig* isolatedVar = nullptr, bool enableInspect = false) {
        const CachedProgram* cp = ensureVariantLoaded(current_scene, isolatedVar, enableInspect);
        if (!cp) return;
        const SceneUniforms& u = cp->uniforms;

        glUseProgram(cp->prog);
        glUniform2f(u.loc_res, static_cast<float>(render_width), static_cast<float>(render_height));
        glUniform4f(u.loc_mouse, mouse_x, mouse_y, 0.0f, 0.0f);
        glUniform1f(u.loc_time, time_sec);
        glUniform1i(u.loc_aa, aa_factor);
        glUniform1i(u.loc_ctss, use_ctss ? 1 : 0);
        glUniform1i(u.loc_ser, use_ser ? 1 : 0);
        glUniform1i(u.loc_transp, use_transparency ? 1 : 0);
        glUniform1i(u.loc_transp_k, transparency_k);
        glUniform1f(u.loc_alpha1, alpha1);
        glUniform1f(u.loc_alpha2, alpha2);
        glUniform1f(u.loc_alpha3, alpha3);
        glUniform1i(u.loc_show1, show_trans_1 ? 1 : 0);
        glUniform1i(u.loc_show2, show_trans_2 ? 1 : 0);
        glUniform1i(u.loc_show3, show_trans_3 ? 1 : 0);
        glUniform1i(u.loc_steps, max_steps);
        glUniform1i(u.loc_cam_static, camera_static ? 1 : 0);
        glUniform1i(u.loc_hq, hq_screenshot ? 1 : 0);
        glUniform1i(u.loc_fix1, fix_bitmask_spillover ? 1 : 0);
        glUniform1i(u.loc_fix2, fix_raymarch_jump ? 1 : 0);
        glUniform1i(u.loc_inv_march, inverse_trans_march ? 1 : 0);
        glUniform1i(u.loc_trav, traversal_mode);
        glUniform1i(u.loc_bitmask, bitmask_mode);
        glUniform1i(u.loc_shadow, shadow_mode);
        glUniform1i(u.loc_zero, 0);
    }

    void uploadInspectHudTexture(const ImageRGB& card) {
        inspect_hud_w = card.width;
        inspect_hud_h = card.height;
        if (!inspect_hud_fbo) glGenFramebuffers(1, &inspect_hud_fbo);
        if (!inspect_hud_tex) glGenTextures(1, &inspect_hud_tex);

        std::vector<unsigned char> flipped(static_cast<size_t>(card.width) * card.height * 3);
        for (int y = 0; y < card.height; y++) {
            const unsigned char* src = &card.pixels[static_cast<size_t>(card.height - 1 - y) * card.width * 3];
            unsigned char* dst = &flipped[static_cast<size_t>(y) * card.width * 3];
            std::copy(src, src + card.width * 3, dst);
        }

        glBindTexture(GL_TEXTURE_2D, inspect_hud_tex);
        glPixelStorei(GL_UNPACK_ALIGNMENT, 1);
        glTexImage2D(GL_TEXTURE_2D, 0, GL_RGB8, card.width, card.height, 0, GL_RGB, GL_UNSIGNED_BYTE, flipped.data());
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_NEAREST);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_NEAREST);

        glBindFramebuffer(GL_FRAMEBUFFER, inspect_hud_fbo);
        glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, inspect_hud_tex, 0);
        glBindFramebuffer(GL_FRAMEBUFFER, fbo);
    }

    void inspectPixel(int px, int py, float time_sec) {
        px = std::clamp(px, 0, std::max(0, render_width - 1));
        py = std::clamp(py, 0, std::max(0, render_height - 1));
        inspect_px = px;
        inspect_py = py;

        if (!inspect_ssbo) glGenBuffers(1, &inspect_ssbo);
        PixelInspectData emptyData{};
        glBindBuffer(GL_SHADER_STORAGE_BUFFER, inspect_ssbo);
        glBufferData(GL_SHADER_STORAGE_BUFFER, sizeof(PixelInspectData), &emptyData, GL_DYNAMIC_READ);
        glBindBufferBase(GL_SHADER_STORAGE_BUFFER, 0, inspect_ssbo);

        const CachedProgram* cp = ensureVariantLoaded(current_scene, nullptr, true);
        if (!cp) return;
        bindSceneUniforms(time_sec, nullptr, true);
        if (cp->uniforms.loc_inspect_pixel >= 0) {
            glUniform2i(cp->uniforms.loc_inspect_pixel, px, py);
        }

        glBindFramebuffer(GL_FRAMEBUFFER, fbo);
        glViewport(0, 0, render_width, render_height);
        glBindVertexArray(vao);
        glEnable(GL_SCISSOR_TEST);
        glScissor(px, py, 1, 1);
        glDrawArrays(GL_TRIANGLES, 0, 3);
        glDisable(GL_SCISSOR_TEST);

        glMemoryBarrier(GL_SHADER_STORAGE_BARRIER_BIT);
        PixelInspectData data{};
        glBindBuffer(GL_SHADER_STORAGE_BUFFER, inspect_ssbo);
        glGetBufferSubData(GL_SHADER_STORAGE_BUFFER, 0, sizeof(PixelInspectData), &data);
        glBindBuffer(GL_SHADER_STORAGE_BUFFER, 0);

        printPixelInspectReport(px, py, data, sceneName(current_scene));
        ImageRGB card = renderInspectHudCard(px, py, data, sceneName(current_scene));
        if (!inspect_out_ppm.empty()) {
            card.savePPM(inspect_out_ppm);
            std::cout << "Saved inspect card: " << inspect_out_ppm << "\n";
        }
        if (!headless) {
            uploadInspectHudTexture(card);
            has_inspect_hud = true;
        }
    }

    double renderFramePipelined(float time_sec, const VariationConfig* isolatedVar = nullptr) {
        bindSceneUniforms(time_sec, isolatedVar);
        glBindVertexArray(vao);

        int current_q = query_idx;
        int prev_q = 1 - query_idx;

        glBeginQuery(GL_TIME_ELAPSED, timer_queries[current_q]);
        glDrawArrays(GL_TRIANGLES, 0, 3);
        glEndQuery(GL_TIME_ELAPSED);

        double result_ms = -1.0;
        if (query_primed) {
            GLuint64 elapsed_ns = 0;
            glGetQueryObjectui64v(timer_queries[prev_q], GL_QUERY_RESULT, &elapsed_ns);
            result_ms = static_cast<double>(elapsed_ns) / 1e6;
        }
        query_idx = prev_q;
        query_primed = true;
        return result_ms;
    }

    double renderFrameSync(float time_sec, const VariationConfig* isolatedVar = nullptr) {
        bindSceneUniforms(time_sec, isolatedVar);
        glBindVertexArray(vao);

        glBeginQuery(GL_TIME_ELAPSED, timer_queries[0]);
        glDrawArrays(GL_TRIANGLES, 0, 3);
        glEndQuery(GL_TIME_ELAPSED);

        GLuint64 elapsed_ns = 0;
        glGetQueryObjectui64v(timer_queries[0], GL_QUERY_RESULT, &elapsed_ns);
        return static_cast<double>(elapsed_ns) / 1e6;
    }

    BenchmarkStats benchmarkVariation(const VariationConfig& v, int scene, int frames) {
        current_scene = scene;
        applyVariation(v);

        const VariationConfig* iso = isolated_benchmarks ? &v : nullptr;
        ensureVariantLoaded(scene, iso);
        glBindFramebuffer(GL_FRAMEBUFFER, fbo);
        glViewport(0, 0, render_width, render_height);

        const int warmup = std::min(10, std::max(3, frames / 5));
        for (int i = 0; i < warmup; i++) {
            renderFrameSync(static_cast<float>(i) * 0.016f, iso);
        }
        glFinish();

        std::vector<double> timings;
        timings.reserve(frames);

        for (int i = 0; i < frames; i++) {
            double ms = renderFrameSync(static_cast<float>(i) * 0.016f, iso);
            timings.push_back(ms);
        }
        glFinish();

        std::sort(timings.begin(), timings.end());
        double sum = std::accumulate(timings.begin(), timings.end(), 0.0);
        double mean = sum / static_cast<double>(timings.size());
        double median = timings[timings.size() / 2];
        double min_val = timings.front();
        double max_val = timings.back();
        double p95 = timings[std::min(timings.size() - 1, static_cast<size_t>(timings.size() * 0.95))];
        double p99 = timings[std::min(timings.size() - 1, static_cast<size_t>(timings.size() * 0.99))];
        double fps = (mean > 0.0) ? (1000.0 / mean) : 0.0;

        return {
            v.id, v.label, scene, v.use_ctss, v.use_ser, v.use_transp,
            v.traversal_mode, v.bitmask_mode, v.shadow_mode, v.aa_factor,
            transparency_k, isolated_benchmarks,
            mean, median, min_val, max_val, p95, p99, fps
        };
    }

    ImageRGB readFBOTopDownRGB() {
        glBindFramebuffer(GL_READ_FRAMEBUFFER, fbo);
        std::vector<unsigned char> raw(static_cast<size_t>(render_width) * render_height * 3);
        glPixelStorei(GL_PACK_ALIGNMENT, 1);
        glReadPixels(0, 0, render_width, render_height, GL_RGB, GL_UNSIGNED_BYTE, raw.data());

        ImageRGB img;
        img.allocate(render_width, render_height);
        size_t rowBytes = static_cast<size_t>(render_width) * 3;
        for (int y = 0; y < render_height; y++) {
            int srcY = render_height - 1 - y;
            std::copy_n(&raw[static_cast<size_t>(srcY) * rowBytes], rowBytes,
                        &img.pixels[static_cast<size_t>(y) * rowBytes]);
        }
        return img;
    }

    struct SavedRenderState {
        int scene;
        bool ctss, ser, transp, fix1, fix2, inv;
        int trav, bitmask, shadow, aa, k;
    };

    SavedRenderState saveState() const {
        return {
            current_scene, use_ctss, use_ser, use_transparency,
            fix_bitmask_spillover, fix_raymarch_jump, inverse_trans_march,
            traversal_mode, bitmask_mode, shadow_mode, aa_factor, transparency_k
        };
    }

    void restoreState(const SavedRenderState& s) {
        current_scene = s.scene;
        use_ctss = s.ctss;
        use_ser = s.ser;
        use_transparency = s.transp;
        fix_bitmask_spillover = s.fix1;
        fix_raymarch_jump = s.fix2;
        inverse_trans_march = s.inv;
        traversal_mode = s.trav;
        bitmask_mode = s.bitmask;
        shadow_mode = s.shadow;
        aa_factor = s.aa;
        transparency_k = s.k;
        query_primed = false;
    }

    void runBenchmarkSuite() {
        SavedRenderState saved = saveState();

        std::vector<int> scenes_to_run;
        if (benchmark_all_scenes) {
            scenes_to_run = {
                SCENE_PRIMITIVES, SCENE_TRANSPARENCY, SCENE_SPONZA,
                SCENE_GRID_BOX, SCENE_TRANSPARENCY_LAYERS, SCENE_TRANSPARENCY_ROW,
                SCENE_TRANSPARENCY_9LAYERS
            };
        } else {
            scenes_to_run = { current_scene };
        }

        std::vector<BenchmarkStats> all_results;

        for (int sc : scenes_to_run) {
            applySceneDefaults(sc, false);
            bool is_transp_scene = isTransparencyScene(sc);
            auto variations = buildBenchmarkVariations(is_transp_scene, true);

            std::cout << "\n=====================================================================================================\n";
            std::cout << "  GPU BENCHMARK SUITE (GL_TIME_ELAPSED, " << (isolated_benchmarks ? "ISOLATED" : "RUNTIME")
                      << ") | Scene " << sc << ": " << sceneName(sc)
                      << " | Resolution: " << render_width << "x" << render_height
                      << " | Frames: " << benchmark_frames << "\n";
            std::cout << "=====================================================================================================\n";

            std::vector<BenchmarkStats> results;
            for (const auto& v : variations) {
                std::cout << "  Running " << std::left << std::setw(26) << v.label << "..." << std::flush;
                BenchmarkStats st = benchmarkVariation(v, sc, benchmark_frames);
                std::cout << " " << std::fixed << std::setprecision(2) << st.mean_ms << " ms ("
                          << std::setprecision(1) << st.fps << " FPS)\n";
                results.push_back(st);
                all_results.push_back(st);
            }

            std::cout << "\n-----------------------------------------------------------------------------------------------------\n";
            std::cout << std::left  << std::setw(24) << "Method"
                      << std::right << std::setw(11) << "Mean(ms)"
                      << std::setw(11) << "Med(ms)"
                      << std::setw(11) << "Min(ms)"
                      << std::setw(11) << "P95(ms)"
                      << std::setw(11) << "P99(ms)"
                      << std::setw(12) << "Equiv.FPS"
                      << "\n";
            std::cout << "-----------------------------------------------------------------------------------------------------\n";

            for (const auto& r : results) {
                std::cout << std::left  << std::setw(24) << r.name
                          << std::right << std::fixed << std::setprecision(3)
                          << std::setw(11) << r.mean_ms
                          << std::setw(11) << r.median_ms
                          << std::setw(11) << r.min_ms
                          << std::setw(11) << r.p95_ms
                          << std::setw(11) << r.p99_ms
                          << std::setprecision(1) << std::setw(12) << r.fps
                          << "\n";
            }
            std::cout << "-----------------------------------------------------------------------------------------------------\n";

            if (results.size() >= 5) {
                const auto& ctss_ser = results[2];
                const auto& ssaa_4  = results[results.size() - 2];
                const auto& ssaa_16 = results[results.size() - 1];
                std::cout << "  Speedup CTSS+SER vs SSAA 2x2 (4spp):  "
                          << std::fixed << std::setprecision(2) << (ssaa_4.mean_ms / ctss_ser.mean_ms) << "x\n"
                          << "  Speedup CTSS+SER vs SSAA 4x4 (16spp): "
                          << std::fixed << std::setprecision(2) << (ssaa_16.mean_ms / ctss_ser.mean_ms) << "x\n";
            }
        }

        if (!csv_output.empty()) {
            std::ofstream csv(csv_output);
            if (csv.is_open()) {
                csv << "Scene,VariantId,Method,CTSS,SER,Transp,Traversal,Bitmask,Shadow,AA,K,Isolated,"
                       "Width,Height,Mean_ms,Median_ms,Min_ms,Max_ms,P95_ms,P99_ms,FPS\n";
                for (const auto& r : all_results) {
                    csv << sceneName(r.scene_id) << "," << r.id << "," << r.name << ","
                        << (r.use_ctss ? 1 : 0) << "," << (r.use_ser ? 1 : 0) << "," << (r.use_transp ? 1 : 0) << ","
                        << traversalModeName(r.traversal_mode) << ","
                        << bitmaskModeName(r.bitmask_mode) << ","
                        << shadowModeName(r.shadow_mode) << ","
                        << r.aa_factor << "," << r.k_depth << "," << (r.isolated ? 1 : 0) << ","
                        << render_width << "," << render_height << ","
                        << r.mean_ms << "," << r.median_ms << "," << r.min_ms << ","
                        << r.max_ms << "," << r.p95_ms << "," << r.p99_ms << "," << r.fps << "\n";
                }
                std::cout << "\nSaved benchmark CSV to: " << csv_output << "\n";
            } else {
                std::cerr << "Failed to write CSV file: " << csv_output << "\n";
            }
        }

        restoreState(saved);
    }

    void runComparisonCapture(const std::string& outDir, float time_sec) {
        SavedRenderState saved = saveState();
        std::error_code ec;
        std::filesystem::create_directories(outDir, ec);

        std::vector<int> scenes_to_run;
        if (benchmark_all_scenes) {
            scenes_to_run = {
                SCENE_PRIMITIVES, SCENE_TRANSPARENCY, SCENE_SPONZA,
                SCENE_GRID_BOX, SCENE_TRANSPARENCY_LAYERS, SCENE_TRANSPARENCY_ROW,
                SCENE_TRANSPARENCY_9LAYERS
            };
        } else {
            scenes_to_run = { current_scene };
        }

        std::ofstream summary(outDir + "/properties_summary.txt");
        int timingFrames = std::min(8, std::max(3, benchmark_frames));

        for (int sc : scenes_to_run) {
            applySceneDefaults(sc, false);
            bool isTransp = isTransparencyScene(sc);
            auto vars = buildBenchmarkVariations(isTransp, true);
            std::vector<ImageRGB> panels;
            panels.reserve(vars.size());

            summary << "=== Scene " << sc << ": " << sceneName(sc)
                    << " (" << render_width << "x" << render_height
                    << ", K=" << transparency_k
                    << ", Isolated=" << (isolated_benchmarks ? 1 : 0) << ") ===\n";

            ImageRGB oldPanel, newPanel;
            bool hasOld = false, hasNew = false;

            for (const auto& v : vars) {
                BenchmarkStats st = benchmarkVariation(v, sc, timingFrames);
                renderFrameSync(time_sec, isolated_benchmarks ? &v : nullptr);
                ImageRGB frame = readFBOTopDownRGB();

                std::string title = "[" + std::string(sceneName(sc)) + "] " + v.label;
                std::string props = v.propLine(transparency_k, st.mean_ms, st.fps);
                ImageRGB labeled = attachLabeledHeader(frame, title, props);

                std::string fname = outDir + "/s" + std::to_string(sc) + "_" + v.id + ".ppm";
                labeled.savePPM(fname);
                panels.push_back(labeled);

                if (v.id == "07_jump_break" || (!isTransp && v.id == "01_sphere_trace")) {
                    oldPanel = labeled;
                    hasOld = true;
                }
                if (v.id == "18_invsdf_dynk" || (!isTransp && v.id == "03_ctss_ser")) {
                    newPanel = labeled;
                    hasNew = true;
                }

                summary << "  " << v.id << " | " << v.label
                        << " | " << props << " -> " << fname << "\n";
            }

            int cols = 3;
            ImageRGB grid = composeSideBySideGrid(panels, cols, 6);
            std::string gridName = outDir + "/s" + std::to_string(sc) + "_side_by_side.ppm";
            grid.savePPM(gridName);
            if (scenes_to_run.size() == 1) {
                grid.savePPM(outDir + "/side_by_side.ppm");
            }
            std::cout << "Saved side-by-side grid: " << gridName << " (" << panels.size() << " panels)\n";

            if (hasOld && hasNew) {
                ImageRGB pair = composeSideBySideGrid({oldPanel, newPanel}, 2, 6);
                std::string pairName = outDir + "/s" + std::to_string(sc) + "_pair_old_vs_new.ppm";
                pair.savePPM(pairName);
                std::cout << "Saved Old vs New comparison pair: " << pairName << "\n";
            }
        }

        summary.close();
        std::cout << "Saved comparison summary: " << outDir << "/properties_summary.txt\n";
        restoreState(saved);
    }

    void captureHighQualityScreenshot(const std::string& filename, float time_sec) {
        int saved_steps = max_steps;
        bool saved_hq = hq_screenshot;

        hq_screenshot = true;
        max_steps = 4096;

        bindSceneUniforms(time_sec);
        glBindVertexArray(vao);

        // Render in scissor tiles so long HQ shader passes never trigger GPU hangcheck
        constexpr int TILES_X = 4;
        constexpr int TILES_Y = 4;
        glEnable(GL_SCISSOR_TEST);
        double total_gpu_ms = 0.0;
        for (int ty = 0; ty < TILES_Y; ty++) {
            int y0 = (ty * render_height) / TILES_Y;
            int y1 = ((ty + 1) * render_height) / TILES_Y;
            for (int tx = 0; tx < TILES_X; tx++) {
                int x0 = (tx * render_width) / TILES_X;
                int x1 = ((tx + 1) * render_width) / TILES_X;
                glScissor(x0, y0, x1 - x0, y1 - y0);
                glBeginQuery(GL_TIME_ELAPSED, timer_queries[0]);
                glDrawArrays(GL_TRIANGLES, 0, 3);
                glEndQuery(GL_TIME_ELAPSED);
                GLuint64 elapsed_ns = 0;
                glGetQueryObjectui64v(timer_queries[0], GL_QUERY_RESULT, &elapsed_ns);
                total_gpu_ms += static_cast<double>(elapsed_ns) / 1e6;
            }
        }
        glDisable(GL_SCISSOR_TEST);

        saveScreenshotPPM(filename);
        std::cout << "HQ Screenshot GPU time: " << std::fixed << std::setprecision(2) << total_gpu_ms << " ms\n";

        hq_screenshot = saved_hq;
        max_steps = saved_steps;
        query_primed = false;
    }

    void saveScreenshotPPM(const std::string& filename) {
        glBindFramebuffer(GL_READ_FRAMEBUFFER, fbo);
        std::vector<unsigned char> pixels(static_cast<size_t>(render_width) * render_height * 3);
        glPixelStorei(GL_PACK_ALIGNMENT, 1);
        glReadPixels(0, 0, render_width, render_height, GL_RGB, GL_UNSIGNED_BYTE, pixels.data());

        std::ofstream ppm(filename, std::ios::binary);
        if (!ppm.is_open()) {
            std::cerr << "Failed to open screenshot output file: " << filename << std::endl;
            return;
        }
        ppm << "P6\n" << render_width << " " << render_height << "\n255\n";
        for (int y = render_height - 1; y >= 0; y--) {
            ppm.write(reinterpret_cast<const char*>(&pixels[static_cast<size_t>(y) * render_width * 3]), render_width * 3);
        }
        std::cout << "Saved screenshot: " << filename << " (" << render_width << "x" << render_height << ")\n";
    }

    void updateWindowTitle(double avg_gpu_ms, double wall_fps) {
        std::ostringstream oss;
        oss << "CTSS+SER (GLFW) | " << sceneName(current_scene)
            << " | " << render_width << "x" << render_height
            << " | CTSS: " << (use_ctss ? "ON" : "OFF")
            << " | SER: " << (use_ser ? "ON" : "OFF")
            << " | Transp: " << (use_transparency ? "ON" : "OFF")
            << " (K=" << transparency_k << ")"
            << " | Trav:" << traversalModeName(traversal_mode)
            << " Mask:" << bitmaskModeName(bitmask_mode)
            << " Shd:" << shadowModeName(shadow_mode)
            << " | AA: " << (aa_factor * aa_factor) << "spp"
            << " | GPU: " << std::fixed << std::setprecision(2) << avg_gpu_ms << " ms"
            << " | FPS: " << static_cast<int>(wall_fps);
        glfwSetWindowTitle(window, oss.str().c_str());
    }

    static void printInteractiveHelp() {
        std::cout << "Interactive GLFW Mode Controls:\n"
                  << "  [Left Mouse Drag] Orbit camera\n"
                  << "  [Right Click / I] Inspect pixel samples & 32-bit cone bitmask\n"
                  << "  [Arrow Keys]      Orbit camera (hold Shift for 2x speed)\n"
                  << "  [+ / -]           Adjust keyboard camera speed\n"
                  << "  [1-6]             Switch scene:\n"
                  << "                      1: Primitives\n"
                  << "                      2: Transparency (Base)\n"
                  << "                      3: Sponza\n"
                  << "                      4: Grid Box\n"
                  << "                      5: Transparency Layers (2 Layers)\n"
                  << "                      6: Transparency Row (3 Layers)\n"
                  << "  [N]               Switch to Scene 7: Transparency 9 Layers\n"
                  << "  [7/J, 8/K, 9/L]   Toggle Glass Layer 1 (Amber), 2 (Cyan), 3 (Magenta)\n"
                  << "  [0]               Toggle all 3 Glass Layers on/off\n"
                  << "  [C]               Toggle CTSS (Cone-Traced Supersampling)\n"
                  << "  [E]               Toggle SER (Subpixel Edge Reconstruction)\n"
                  << "  [T]               Toggle K-Bitmasks Transparency\n"
                  << "  [M]               Cycle Traversal mode (SingleSkip -> Jump0.18 -> SkipMask -> InverseSDF -> SkipBorder)\n"
                  << "  [P]               Cycle Bitmask mode (Break -> Spillover -> DynMult)\n"
                  << "  [O]               Cycle Shadow mode (Opaque -> Scalar -> Colored)\n"
                  << "  [X]               Cycle curated comparison preset\n"
                  << "  [F1 / F2 / F3]    Legacy shortcuts for bitmask / jump / inverse-SDF\n"
                  << "  [A]               Cycle SSAA (1x1 -> 2x2 -> 3x3 -> 4x4)\n"
                  << "  [V / Shift+V]     Cycle 16:9 resolution (360p -> 540p -> 720p -> 900p -> 1080p -> 1440p -> 4K)\n"
                  << "  [Space]           Toggle camera auto-spin\n"
                  << "  [R]               Reset camera\n"
                  << "  [B]               Run isolated GPU benchmark suite for current scene\n"
                  << "  [G]               Capture labeled side-by-side comparison screenshots (.ppm)\n"
                  << "  [S]               Save screenshot (.ppm)\n"
                  << "  [H]               Save high-quality screenshot (small steps <= 0.01 / 1x cone)\n"
                  << "  [ESC / Q]         Quit\n\n";
    }
};

static void printUsage(const char* prog) {
    std::cout << "Usage: " << prog << " [options]\n"
              << "Options:\n"
              << "  --benchmark            Run automated GPU benchmark suite on launch\n"
              << "  --headless             Run offscreen via FBO without showing a window\n"
              << "  --scene <1..7|all>     Select scene (1: Primitives, 2: Transp, 3: Sponza,\n"
              << "                                       4: Grid Box, 5: 2-Layer Transp, 6: 3-Layer Row, 7: 9-Layer)\n"
              << "  --frames <N>           Frames per benchmark configuration (default: 50)\n"
              << "  --width <W>            Render width (default: 1280)\n"
              << "  --height <H>           Render height (default: 720)\n"
              << "  --res <preset>         16:9 preset: 360p, 540p, 720p, 900p, 1080p, 1440p, 4k\n"
              << "  --ctss <0|1>           Enable/disable CTSS (default: 1)\n"
              << "  --ser <0|1>            Enable/disable SER (default: 1)\n"
              << "  --transparency <0|1>   Override K-Bitmasks transparency toggle\n"
              << "  --traversal <0..4>     Traversal mode (0:SingleSkip, 1:Jump0.18, 2:SkipMask, 3:InverseSDF, 4:SkipBorder)\n"
              << "  --bitmask <0..2>       Bitmask mode (0:Break, 1:Spillover, 2:DynMult)\n"
              << "  --shadow <0..2>        Shadow mode (0:Opaque, 1:Scalar, 2:Colored)\n"
              << "  --isolated <0|1>       Compile isolated per-variant GLSL programs in benchmark/compare (default: 1)\n"
              << "  --fix1 <0|1>           Legacy alias for bitmask DynMult (default: 1)\n"
              << "  --fix2 <0|1>           Legacy alias for SkipMask+ traversal (default: 1)\n"
              << "  --inv-march <0|1>      Legacy alias for InverseSDF traversal (default: 1)\n"
              << "  --k <2..8>             Override K-Bitmasks K depth (default: scene-specific)\n"
              << "  --layers <XYZ>         3-digit layer visibility for Scene 6 (e.g. 111, 101)\n"
              << "  --aa <1..4>            Initial SSAA grid factor NxN (default: 1)\n"
              << "  --csv <path>           Save benchmark results to CSV\n"
              << "  --compare-screenshots <dir> Capture labeled comparison PPMs + side-by-side grid to <dir>\n"
              << "  --inspect <x>,<y>      Run zero-overhead pixel sample inspector at (x,y) and print breakdown\n"
              << "  --inspect-out <path>   Save visual inspector HUD card as PPM\n"
              << "  --screenshot <path>    Render a frame and save PPM screenshot\n"
              << "  --hq-screenshot <path> Render a high-quality frame (small steps) and save PPM\n"
              << "  -h, --help             Show help message\n";
}

int main(int argc, char** argv) {
    CTSSApp app;

    for (int i = 1; i < argc; i++) {
        std::string arg = argv[i];
        if (arg == "--benchmark") {
            app.run_benchmark_on_start = true;
        } else if (arg == "--headless") {
            app.headless = true;
        } else if (arg == "--scene" && i + 1 < argc) {
            std::string val = argv[++i];
            if (val == "all") {
                app.benchmark_all_scenes = true;
            } else {
                app.current_scene = std::clamp(std::stoi(val), 1, CTSSApp::NUM_SCENES);
            }
        } else if (arg == "--frames" && i + 1 < argc) {
            app.benchmark_frames = std::stoi(argv[++i]);
        } else if (arg == "--width" && i + 1 < argc) {
            app.render_width = std::max(1, std::stoi(argv[++i]));
        } else if (arg == "--height" && i + 1 < argc) {
            app.render_height = std::max(1, std::stoi(argv[++i]));
        } else if (arg == "--res" && i + 1 < argc) {
            std::string r = argv[++i];
            std::transform(r.begin(), r.end(), r.begin(), [](unsigned char c) { return std::tolower(c); });
            if (r == "2160p") r = "4k";
            bool matched = false;
            for (int p = 0; p < NUM_RES_PRESETS; p++) {
                std::string lbl = RES_PRESETS_16_9[p].label;
                std::transform(lbl.begin(), lbl.end(), lbl.begin(), [](unsigned char c) { return std::tolower(c); });
                if (r == lbl) {
                    app.res_preset_idx = p;
                    app.render_width = RES_PRESETS_16_9[p].width;
                    app.render_height = RES_PRESETS_16_9[p].height;
                    matched = true;
                    break;
                }
            }
            if (!matched) {
                std::cerr << "Unknown resolution preset: " << r << "\n";
                return 1;
            }
        } else if (arg == "--ctss" && i + 1 < argc) {
            app.use_ctss = (std::stoi(argv[++i]) != 0);
        } else if (arg == "--ser" && i + 1 < argc) {
            app.use_ser = (std::stoi(argv[++i]) != 0);
        } else if (arg == "--transparency" && i + 1 < argc) {
            app.use_transparency = (std::stoi(argv[++i]) != 0);
            app.cli_transp_set = true;
        } else if (arg == "--traversal" && i + 1 < argc) {
            app.traversal_mode = std::clamp(std::stoi(argv[++i]), 0, 4);
            app.fix_raymarch_jump = (app.traversal_mode >= TRAVERSAL_SKIP_MASK);
            app.inverse_trans_march = (app.traversal_mode == TRAVERSAL_INVERSE_SDF);
            app.cli_trav_set = true;
        } else if (arg == "--bitmask" && i + 1 < argc) {
            app.bitmask_mode = std::clamp(std::stoi(argv[++i]), 0, 2);
            app.fix_bitmask_spillover = (app.bitmask_mode == BITMASK_DYNAMIC_MULT);
            app.cli_bitmask_set = true;
        } else if (arg == "--shadow" && i + 1 < argc) {
            app.shadow_mode = std::clamp(std::stoi(argv[++i]), 0, 2);
            app.cli_shadow_set = true;
        } else if (arg == "--isolated" && i + 1 < argc) {
            app.isolated_benchmarks = (std::stoi(argv[++i]) != 0);
        } else if (arg == "--inspect" && i + 1 < argc) {
            std::string coords = argv[++i];
            size_t comma = coords.find(',');
            if (comma != std::string::npos) {
                app.cli_inspect_x = std::stoi(coords.substr(0, comma));
                app.cli_inspect_y = std::stoi(coords.substr(comma + 1));
                app.inspect_on_start = true;
            } else {
                std::cerr << "Invalid --inspect format (expected <x>,<y>): " << coords << "\n";
                return 1;
            }
        } else if (arg == "--inspect-out" && i + 1 < argc) {
            app.inspect_out_ppm = argv[++i];
        } else if (arg == "--fix1" && i + 1 < argc) {
            app.fix_bitmask_spillover = (std::stoi(argv[++i]) != 0);
            app.bitmask_mode = app.fix_bitmask_spillover ? BITMASK_DYNAMIC_MULT : BITMASK_LEGACY_BREAK;
        } else if (arg == "--fix2" && i + 1 < argc) {
            app.fix_raymarch_jump = (std::stoi(argv[++i]) != 0);
            app.traversal_mode = app.fix_raymarch_jump
                ? (app.inverse_trans_march ? TRAVERSAL_INVERSE_SDF : TRAVERSAL_SKIP_MASK)
                : TRAVERSAL_LEGACY_JUMP;
        } else if (arg == "--inv-march" && i + 1 < argc) {
            app.inverse_trans_march = (std::stoi(argv[++i]) != 0);
            app.traversal_mode = app.inverse_trans_march ? TRAVERSAL_INVERSE_SDF : TRAVERSAL_SKIP_MASK;
        } else if (arg == "--k" && i + 1 < argc) {
            app.transparency_k = std::clamp(std::stoi(argv[++i]), 2, 8);
            app.cli_k_set = true;
        } else if (arg == "--layers" && i + 1 < argc) {
            std::string bits = argv[++i];
            if (bits.size() >= 3) {
                app.show_trans_1 = (bits[0] != '0');
                app.show_trans_2 = (bits[1] != '0');
                app.show_trans_3 = (bits[2] != '0');
            }
        } else if (arg == "--aa" && i + 1 < argc) {
            app.aa_factor = std::clamp(std::stoi(argv[++i]), 1, 4);
        } else if (arg == "--csv" && i + 1 < argc) {
            app.csv_output = argv[++i];
        } else if (arg == "--compare-screenshots" && i + 1 < argc) {
            app.compare_screenshots_dir = argv[++i];
        } else if (arg == "--screenshot" && i + 1 < argc) {
            app.screenshot_output = argv[++i];
        } else if (arg == "--hq-screenshot" && i + 1 < argc) {
            app.hq_screenshot_output = argv[++i];
        } else if (arg == "--help" || arg == "-h") {
            printUsage(argv[0]);
            return 0;
        } else {
            std::cerr << "Unknown argument: " << arg << "\n";
            printUsage(argv[0]);
            return 1;
        }
    }

    if (!app.init()) {
        std::cerr << "Initialization failed.\n";
        return 1;
    }

    app.run();
    return 0;
}
