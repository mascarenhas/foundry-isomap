#ifndef ISOSTUDIO_SAFEIO_H
#define ISOSTUDIO_SAFEIO_H

/* File descriptors, lengths or 0 on success; negative errno on failure. */
int studio_root(const char *directory);
int studio_input(int root, const char *relative, int limit, int *size);
int studio_read_file(int fd, void *out, int size);
int studio_atomic(int root, const char *relative, const void *data, int size, int overwrite);
/* Publish consumes both descriptors, including on failure. */
#define STUDIO_PUBLISHED_UNSYNCED (-100000)
int studio_stage(int root, const char *relative, const void *data, int size, int *dir, char tmp[40]);
int studio_pread_all(int fd, void *out, int size);
int studio_publish(int dir, int fd, const char *tmp, const char *leaf, int overwrite);
int studio_discard(int dir, int fd, const char *tmp);
void studio_close(int fd);
const char *studio_error(int status);

int studio_protocol_open(void);
int studio_read_some(int fd, void *data, int capacity);
int studio_write_all(int fd, const void *data, int size);

#endif
