#include "LogFile.h"
#include <assert.h>
#include <stdlib.h>
#include <fstream>
#include <string>

static std::string readFile(const std::string &path) {
    std::ifstream input(path);
    assert(input.good());
    return std::string(std::istreambuf_iterator<char>(input), {});
}

static void testButton() {
    RecordButton key;
    assert(!key.update(true, 10));
    assert(!key.update(false, 20)); // bounce
    assert(!key.update(true, 25));
    assert(!key.update(true, 55));
    assert(!key.update(true, 2024));
    assert(key.update(true, 2025));
    assert(!key.update(true, 6500)); // latch even through release bounce
    assert(!key.update(false, 6501));
    assert(!key.update(true, 6510));
    assert(!key.update(false, 6600));
    assert(!key.update(false, 6630));
    assert(!key.update(true, 6800));
    assert(!key.update(true, 6900));
    assert(!key.update(false, 8799));
    assert(!key.update(false, 8900));
    assert(!key.update(true, UINT32_MAX - 1000));
    assert(!key.update(true, UINT32_MAX - 900));
    assert(!key.update(true, 998));
    assert(key.update(true, 999));
}

static void testLogging() {
    char dir[] = "/tmp/logger-test-XXXXXX";
    assert(mkdtemp(dir));
    auto path = std::string(dir) + "/LOG00001.CSV";
    Frame f{4294967297ULL, 0x321, {0, 0xf0, 0x12, 0x33, 0x55, 0x7f, 0x80, 0xff},
            8, false, false, Kind::Frame};
    LogFile log;
    assert(log.start(dir));
    std::string expected(Header);
    for (int i = 0; i < 1000; i++) {
        assert(log.append(f));
        expected += "4294967297,321,0,0,8,00F01233557F80FF\n";
    }
    assert(log.sync());
    assert(readFile(path) == expected);
    f.extended = true;
    f.remote = true;
    assert(log.append(f));
    expected += "4294967297,00000321,1,1,8,\n";
    f.remote = false;
    f.dlc = 0;
    assert(log.append(f));
    expected += "4294967297,00000321,1,0,0,\n";
    assert(log.finish());
    assert(readFile(path) == expected);
    LogFile afterReboot;
    assert(afterReboot.start(dir));
    assert(afterReboot.index() == 2);
    assert(afterReboot.finish());
    assert(readFile(path) == expected);
    assert(unlink(path.c_str()) == 0);
    assert(unlink((std::string(dir) + "/LOG00002.CSV").c_str()) == 0);
    assert(rmdir(dir) == 0);
    assert(!log.start(dir));
}

int main() {
    for (auto state : {State::Boot, State::Ready, State::Starting}) {
        assert(indicator(state, 0) == Light::Green);
    }
    for (auto state : {State::Recording, State::Stopping}) {
        assert(indicator(state, 0) == Light::Red);
        assert(indicator(state, 375) == Light::Red);
    }
    assert(indicator(State::SdError, 150) == Light::Off);
    assert(indicator(State::SdError, 300) == Light::Green);
    assert(indicator(State::CanError, 150) == Light::Green);
    assert(indicator(State::CanError, 300) == Light::Off);
    testButton();
    testLogging();
    puts("Indicator, button and recording tests passed");
}
