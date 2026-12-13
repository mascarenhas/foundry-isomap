#ifndef ISOSTUDIO_EGL_H
#define ISOSTUDIO_EGL_H

/* The public boundary deliberately needs neither EGL nor GL development headers. */
typedef void *(*StudioGLProc)(const char *name);
void *studio_egl_open(void);
StudioGLProc studio_egl_loader(void *state);
void studio_egl_close(void *state);

#endif
