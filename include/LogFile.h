#pragma once

#include "Logger.h"
#include <errno.h>
#include <fcntl.h>
#include <unistd.h>

// Arduino File::flush() hides filesystem errors. Use the mounted FAT VFS
// directly so a short write, failed sync or failed close is visible.
class LogFile {
    int fd = -1;
    unsigned number = 0;
    char buffer[8192];
    size_t used = 0;

    bool writeBuffer() {
        if (!used) return true;
        bool ok = write(fd, buffer, used) == (ssize_t)used;
        used = 0;
        return ok;
    }

public:
    bool active() const { return fd >= 0; }
    unsigned index() const { return number; }

    bool start(const char *mount) {
        char path[64];
        while (number < 99999) {
            snprintf(path, sizeof(path), "%s/LOG%05u.CSV", mount, ++number);
            fd = open(path, O_WRONLY | O_CREAT | O_EXCL, 0644);
            if (active()) {
                return write(fd, Header, sizeof(Header) - 1) == sizeof(Header) - 1
                    && fsync(fd) == 0;
            }
            if (errno != EEXIST) return false;
        }
        return false;
    }

    bool append(const Frame &frame) {
        char line[MaxLine];
        size_t len = formatFrame(frame, line);
        if (used + len > sizeof(buffer) && !writeBuffer()) return false;
        memcpy(buffer + used, line, len);
        used += len;
        return true;
    }

    bool sync() { return writeBuffer() && fsync(fd) == 0; }

    bool finish() {
        bool ok = sync();
        if (close(fd) != 0) ok = false;
        fd = -1;
        return ok;
    }
};
