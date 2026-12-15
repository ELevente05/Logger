#pragma once

#include <stdint.h>
#include <stdio.h>
#include <string.h>

class RecordButton {
    bool raw = false, stable = false, fired = false;
    uint32_t changed = 0, pressed = 0;

public:
    bool update(bool down, uint32_t now) {
        if (down != raw) {
            raw = down;
            changed = now;
        }
        if (raw != stable && now - changed >= 30) {
            stable = raw;
            pressed = changed;
            fired = false;
        }
        if (!raw || !stable || fired || now - pressed < 2000) return false;
        fired = true;
        return true;
    }
};

enum class Kind : uint8_t { Frame, Start, Stop };

struct Frame {
    uint64_t us;
    uint32_t id;
    uint8_t data[8];
    uint8_t dlc;
    bool extended, remote;
    Kind kind;
};

constexpr char Header[] = "time_us,id_hex,extended,rtr,dlc,data_hex\n";
constexpr size_t MaxLine = 64;

inline size_t formatFrame(const Frame &f, char (&line)[MaxLine]) {
    const char hex[] = "0123456789ABCDEF";
    size_t n = snprintf(line, MaxLine, "%llu,%0*X,%d,%d,%u,",
                        (unsigned long long)f.us, f.extended ? 8 : 3,
                        (unsigned)f.id, f.extended, f.remote, (unsigned)f.dlc);
    for (unsigned i = 0; !f.remote && i < f.dlc && i < sizeof(f.data); ++i) {
        line[n++] = hex[f.data[i] >> 4];
        line[n++] = hex[f.data[i] & 15];
    }
    line[n++] = '\n';
    return n;
}

enum class State { Boot, Ready, Starting, Recording, Stopping, SdError, CanError };
enum class Light { Off, Green, Red };

inline Light indicator(State state, uint32_t now) {
    switch (state) {
        case State::Recording:
        case State::Stopping: return Light::Red; // wait for the SD close acknowledgement
        case State::SdError: return now % 1000 < 250 ? Light::Off : Light::Green;
        case State::CanError: return now % 250 < 125 ? Light::Off : Light::Green;
        default: return Light::Green;
    }
}
