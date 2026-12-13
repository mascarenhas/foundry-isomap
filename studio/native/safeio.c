#define _GNU_SOURCE
#include "safeio.h"
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <linux/openat2.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/random.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <unistd.h>

void studio_close(int fd) {
    if (fd >= 0) close(fd);
}

const char *studio_error(int status) {
    return strerror(-status);
}

int studio_protocol_open(void) {
    /* Reserve stdout for protocol traffic before any driver can print to it. */
    int fd = fcntl(STDOUT_FILENO, F_DUPFD_CLOEXEC, 3);
    if (fd < 0) return -errno;
    if (dup2(STDERR_FILENO, STDOUT_FILENO) < 0 || signal(SIGPIPE, SIG_IGN) == SIG_ERR) {
        int status = -errno;
        close(fd);
        return status;
    }
    return fd;
}

int studio_read_some(int fd, void *data, int capacity) {
    if (capacity < 0) return -EINVAL;
    ssize_t n;
    do n = read(fd, data, (size_t)capacity); while (n < 0 && errno == EINTR);
    return n < 0 ? -errno : (int)n;
}

int studio_write_all(int fd, const void *data, int size) {
    if (size < 0) return -EINVAL;
    const unsigned char *p = data;
    while (size > 0) {
        ssize_t n = write(fd, p, (size_t)size);
        if (n < 0 && errno == EINTR) continue;
        if (n <= 0) return n < 0 ? -errno : -EIO;
        size -= (int)n;
        p += n;
    }
    return 0;
}

int studio_root(const char *directory) {
    char *canonical = realpath(directory, NULL);
    if (!canonical) return -errno;
    int fd = open(canonical, O_DIRECTORY | O_PATH | O_CLOEXEC | O_NOFOLLOW);
    int result = fd < 0 ? -errno : fd;
    free(canonical);
    return result;
}

/* The caller supplies the trusted root. Every subsequent operation uses that
 * pinned directory (or an opened child thereof), never a reconstructed path. */
static int valid_relative(const char *name) {
    if (strchr(name, '\\') || strchr(name, ':') || strlen(name) >= PATH_MAX) return 0;
    for (const char *p = name; ; ) {
        if (!*p || *p == '.' || *p == '/') return 0;
        const char *slash = strchr(p, '/');
        if (!slash) return 1;
        p = slash + 1;
    }
}

static int beneath(int root, const char *name, int flags) {
    struct open_how how = {
        .flags = (unsigned)(flags | O_CLOEXEC | O_NOFOLLOW),
        .resolve = RESOLVE_BENEATH | RESOLVE_NO_SYMLINKS | RESOLVE_NO_MAGICLINKS
    };
    int fd = (int)syscall(SYS_openat2, root, name, &how, sizeof(how));
    return fd < 0 ? -errno : fd;
}

int studio_input(int root, const char *relative, int limit, int *size) {
    if (!valid_relative(relative) || limit < 0) return -EINVAL;
    int fd = beneath(root, relative, O_RDONLY | O_NONBLOCK | O_NOCTTY);
    if (fd < 0) return fd;
    struct stat st;
    int status;
    if (fstat(fd, &st) < 0) status = -errno;
    else if (!S_ISREG(st.st_mode)) status = -EINVAL;
    else if (st.st_size < 0 || st.st_size > limit) status = -EFBIG;
    else {
        *size = (int)st.st_size;
        return fd;
    }
    close(fd);
    return status;
}

int studio_read_file(int fd, void *out, int size) {
    unsigned char *p = out;
    while (size > 0) {
        int n = studio_read_some(fd, p, size);
        if (n <= 0) return n < 0 ? n : -EIO;
        p += n;
        size -= n;
    }
    /* Reject growth since fstat rather than accepting a truncated file. */
    unsigned char extra;
    int n = studio_read_some(fd, &extra, 1);
    return n > 0 ? -EFBIG : n;
}

static int atomic_at(int parent, const char *name, const void *data, int size, int overwrite) {
    struct stat st;
    if (fstatat(parent, name, &st, AT_SYMLINK_NOFOLLOW) == 0) {
        if (!S_ISREG(st.st_mode)) return -EINVAL;
        if (!overwrite) return -EEXIST;
    } else if (errno != ENOENT) return -errno;

    unsigned long long nonce;
    ssize_t n;
    do n = getrandom(&nonce, sizeof(nonce), 0); while (n < 0 && errno == EINTR);
    if (n != sizeof(nonce)) return n < 0 ? -errno : -EIO;
    char tmp[40];
    snprintf(tmp, sizeof(tmp), ".isostudio-%016llx.tmp", nonce);
    int fd = openat(parent, tmp, O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC | O_NOFOLLOW, 0600);
    if (fd < 0) return -errno;
    int rc = studio_write_all(fd, data, size);
    /* Studio is single-threaded. Never temporarily relax the process umask. */
    mode_t mask = umask(0777);
    umask(mask);
    if (!rc && fchmod(fd, 0666 & ~mask)) rc = -errno;
    if (!rc && fsync(fd)) rc = -errno;
    if (close(fd) && !rc) rc = -errno;
    if (!rc && renameat2(parent, tmp, parent, name, overwrite ? 0 : RENAME_NOREPLACE)) rc = -errno;
    if (rc) unlinkat(parent, tmp, 0);
    return rc;
}

int studio_atomic(int root, const char *relative, const void *data, int size, int overwrite) {
    if (!valid_relative(relative) || size < 0) return -EINVAL;
    const char *ext = strrchr(relative, '.');
    if (!ext || (strcasecmp(ext, ".png") && strcasecmp(ext, ".zip"))) return -EINVAL;
    const char *slash = strrchr(relative, '/');
    if (!slash) return atomic_at(root, relative, data, size, overwrite);
    char path[PATH_MAX];
    size_t length = (size_t)(slash - relative);
    memcpy(path, relative, length);
    path[length] = '\0';
    int parent = beneath(root, path, O_PATH | O_DIRECTORY);
    if (parent < 0) return parent;
    int rc = atomic_at(parent, slash + 1, data, size, overwrite);
    close(parent);
    return rc;
}
