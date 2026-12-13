#include "egl.h"
#include <dlfcn.h>
#include <stdlib.h>

/* Linux EGL 1.5 ABI. Load it only for a headless render; the editor's native
 * CUI renderer, file tools and MCP protocol don't require libEGL at startup. */
enum {
    PLATFORM_SURFACELESS_MESA = 0x31DD, OPENGL_ES_API = 0x30A0,
    SURFACE_TYPE = 0x3033, PBUFFER_BIT = 1, RENDERABLE_TYPE = 0x3040, ES3_BIT = 0x40,
    RED_SIZE = 0x3024, GREEN_SIZE = 0x3023, BLUE_SIZE = 0x3022, ALPHA_SIZE = 0x3021,
    WIDTH = 0x3057, HEIGHT = 0x3056, CONTEXT_CLIENT_VERSION = 0x3098, NONE = 0x3038
};

typedef struct {
    void *library, *display, *surface, *context;
    StudioGLProc get_proc;
    unsigned (*make_current)(void *, void *, void *, void *);
    unsigned (*destroy_context)(void *, void *);
    unsigned (*destroy_surface)(void *, void *);
    unsigned (*terminate)(void *);
} StudioEGL;

StudioGLProc studio_egl_loader(void *state) {
    return ((StudioEGL *)state)->get_proc;
}

void studio_egl_close(void *state) {
    StudioEGL *gl = state;
    if (!gl) return;
    if (gl->context) {
        gl->make_current(gl->display, NULL, NULL, NULL);
        gl->destroy_context(gl->display, gl->context);
    }
    if (gl->surface) gl->destroy_surface(gl->display, gl->surface);
    if (gl->display) gl->terminate(gl->display);
    if (gl->library) dlclose(gl->library);
    free(gl);
}

void *studio_egl_open(void) {
    StudioEGL *gl = calloc(1, sizeof(*gl));
    if (!gl) return NULL;
    gl->library = dlopen("libEGL.so.1", RTLD_NOW | RTLD_LOCAL);
    if (!gl->library) goto fail;
    void *(*current)(void);
    void *(*get_display)(unsigned, void *, const void *);
    unsigned (*initialize)(void *, int *, int *), (*bind_api)(unsigned);
    unsigned (*choose_config)(void *, const int *, void **, int, int *);
    void *(*create_surface)(void *, void *, const int *);
    void *(*create_context)(void *, void *, void *, const int *);
#define LOAD(dest, name) do { dest = dlsym(gl->library, "egl" #name); if (!dest) goto fail; } while (0)
    LOAD(current, GetCurrentContext);
    LOAD(get_display, GetPlatformDisplay);
    LOAD(initialize, Initialize);
    LOAD(bind_api, BindAPI);
    LOAD(choose_config, ChooseConfig);
    LOAD(create_surface, CreatePbufferSurface);
    LOAD(create_context, CreateContext);
    LOAD(gl->get_proc, GetProcAddress);
    LOAD(gl->make_current, MakeCurrent);
    LOAD(gl->destroy_context, DestroyContext);
    LOAD(gl->destroy_surface, DestroySurface);
    LOAD(gl->terminate, Terminate);
#undef LOAD
    if (current()) goto fail; /* Never evict a host's live context. */
    void *display = get_display(PLATFORM_SURFACELESS_MESA, NULL, NULL);
    if (!display || !initialize(display, NULL, NULL)) goto fail;
    gl->display = display;
    const int attrs[] = {SURFACE_TYPE, PBUFFER_BIT, RENDERABLE_TYPE, ES3_BIT,
                         RED_SIZE, 8, GREEN_SIZE, 8, BLUE_SIZE, 8, ALPHA_SIZE, 8, NONE};
    void *config = NULL;
    int count = 0;
    if (!bind_api(OPENGL_ES_API) || !choose_config(display, attrs, &config, 1, &count) || !count) goto fail;
    const int surface[] = {WIDTH, 1, HEIGHT, 1, NONE};
    gl->surface = create_surface(display, config, surface);
    if (!gl->surface) goto fail;
    const int es3[] = {CONTEXT_CLIENT_VERSION, 3, NONE};
    gl->context = create_context(display, config, NULL, es3);
    if (!gl->context || !gl->make_current(display, gl->surface, gl->surface, gl->context)) goto fail;
    return gl;
fail:
    studio_egl_close(gl);
    return NULL;
}
