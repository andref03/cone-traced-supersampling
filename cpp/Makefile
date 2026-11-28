CXX ?= g++
CC  ?= gcc

CXXFLAGS := -O3 -std=c++17 -Wall -Wextra $(shell pkg-config --cflags gl)
CFLAGS   := -O2 -std=c99 -D_DEFAULT_SOURCE

GL_LIBS  := $(shell pkg-config --libs gl)

# Detect system GLFW3 via pkg-config, otherwise build vendored GLFW 3.4 (X11 + Wayland)
HAS_SYS_GLFW := $(shell pkg-config --exists glfw3 && echo 1 || echo 0)

ifeq ($(HAS_SYS_GLFW),1)
    GLFW_CFLAGS := $(shell pkg-config --cflags glfw3)
    GLFW_LIBS   := $(shell pkg-config --libs glfw3)
    GLFW_DEP    :=
else
    GLFW_DIR    := vendor/glfw
    GLFW_BUILD  := build/glfw
    GLFW_LIB    := build/libglfw3.a
    GLFW_CFLAGS := -I$(GLFW_DIR)/include
    GLFW_LIBS   := $(GLFW_LIB) -ldl -lpthread
    GLFW_DEP    := $(GLFW_LIB)

    GLFW_DEFS   := -D_GLFW_X11 -D_GLFW_WAYLAND -DHAVE_MEMFD_CREATE
    GLFW_INCS   := -I$(GLFW_DIR)/include -I$(GLFW_DIR)/src -I$(GLFW_BUILD)

    GLFW_WL_XMLS := wayland viewporter xdg-shell idle-inhibit-unstable-v1 \
                    pointer-constraints-unstable-v1 relative-pointer-unstable-v1 \
                    fractional-scale-v1 xdg-activation-v1 xdg-decoration-unstable-v1
    GLFW_WL_HDRS := $(patsubst %,$(GLFW_BUILD)/%-client-protocol.h,$(GLFW_WL_XMLS)) \
                    $(patsubst %,$(GLFW_BUILD)/%-client-protocol-code.h,$(GLFW_WL_XMLS))

    GLFW_SRCS := context.c init.c input.c monitor.c platform.c vulkan.c window.c \
                 egl_context.c osmesa_context.c \
                 null_init.c null_monitor.c null_window.c null_joystick.c \
                 posix_time.c posix_thread.c posix_module.c posix_poll.c \
                 linux_joystick.c xkb_unicode.c \
                 x11_init.c x11_monitor.c x11_window.c glx_context.c \
                 wl_init.c wl_monitor.c wl_window.c

    GLFW_OBJS := $(patsubst %.c,$(GLFW_BUILD)/%.o,$(GLFW_SRCS))
endif

SRC := src/main.cpp
BIN := bin/ctss_glfw

all: $(BIN)

deps:
	@if [ ! -d "$(GLFW_DIR)" ]; then \
		mkdir -p vendor && \
		git clone --depth 1 --branch 3.4 https://github.com/glfw/glfw.git "$(GLFW_DIR)"; \
	fi

ifeq ($(HAS_SYS_GLFW),0)
$(GLFW_DIR)/src/%.c:
	@$(MAKE) deps

$(GLFW_DIR)/deps/wayland/%.xml:
	@$(MAKE) deps

$(GLFW_BUILD):
	mkdir -p $(GLFW_BUILD)

$(GLFW_BUILD)/%-client-protocol.h: $(GLFW_DIR)/deps/wayland/%.xml | $(GLFW_BUILD)
	wayland-scanner client-header $< $@

$(GLFW_BUILD)/%-client-protocol-code.h: $(GLFW_DIR)/deps/wayland/%.xml | $(GLFW_BUILD)
	wayland-scanner private-code $< $@

$(GLFW_BUILD)/%.o: $(GLFW_DIR)/src/%.c $(GLFW_WL_HDRS) | $(GLFW_BUILD)
	$(CC) $(CFLAGS) $(GLFW_DEFS) $(GLFW_INCS) -c $< -o $@

$(GLFW_LIB): $(GLFW_OBJS)
	ar rcs $@ $^
endif

bin:
	mkdir -p bin

$(BIN): $(SRC) src/gl_loader.hpp src/comparison_utils.hpp src/pixel_inspector.hpp $(GLFW_DEP) | bin
	$(CXX) $(CXXFLAGS) $(GLFW_CFLAGS) $(SRC) -o $(BIN) $(GLFW_LIBS) $(GL_LIBS) -lm

run: $(BIN)
	./$(BIN)

benchmark: $(BIN)
	./$(BIN) --benchmark --headless --frames 50

clean:
	rm -rf bin build *.ppm *.csv

distclean: clean
	rm -rf vendor

.PHONY: all deps run benchmark clean distclean
