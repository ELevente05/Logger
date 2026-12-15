#include <Arduino.h>
#include <SD.h>
#include <SPI.h>
#include <driver/twai.h>
#include <esp_timer.h>
#include "LogFile.h"

namespace {
constexpr int Button = 38, Red = 42, Green = 41;
constexpr int SdCs = 9, Can2Cs = 10, Mosi = 11, Sck = 12, Miso = 13;
constexpr char Mount[] = "/sd";
constexpr unsigned Baud = 921600;

enum class State { Boot, Ready, Starting, Recording, Stopping, SdError, CanError };
const char *const names[] = {"BOOT", "READY", "STARTING", "RECORDING", "STOPPING",
                             "SD_ERROR", "CAN_ERROR"};
struct Reply {
    State state;
    unsigned file;
};
struct Status {
    State state;
    unsigned file, received, canLost, sdLost, usbLost, errors;
};

QueueHandle_t diskQueue, replies, usbQueue, updates;
Status status{};
RecordButton button;
bool stopPending = false, sessionLoss = false;
LogFile logFile;

bool startCan() {
    twai_general_config_t general = TWAI_GENERAL_CONFIG_DEFAULT(GPIO_NUM_4, GPIO_NUM_5, TWAI_MODE_LISTEN_ONLY);
    general.tx_queue_len = 0;
    general.rx_queue_len = 256;
    twai_timing_config_t timing = TWAI_TIMING_CONFIG_500KBITS();
    twai_filter_config_t filter = TWAI_FILTER_CONFIG_ACCEPT_ALL();
    return twai_driver_install(&general, &timing, &filter) == ESP_OK && twai_start() == ESP_OK;
}

void reply(State state) {
    Reply message{state, logFile.index()};
    xQueueSend(replies, &message, portMAX_DELAY);
}

bool mountCard() {
    return SD.begin(SdCs, SPI, 20000000, Mount) && SD.cardType() != CARD_NONE;
}

// This task alone owns SPI, the SD mount and the file. The stop marker follows
// the last recorded frame in the same FIFO, even when the card stalls.
void diskWorker(void *) {
    SPI.begin(Sck, Miso, Mosi, SdCs);
    reply(mountCard() ? State::Ready : State::SdError);
    uint32_t lastSync = millis();
    for (;;) {
        Frame item;
        bool ok = true;
        if (xQueueReceive(diskQueue, &item, pdMS_TO_TICKS(50))) {
            if (item.kind == Kind::Start) {
                // J1's card detect switch is not routed. Never reuse cached
                // FAT metadata across a possible card change while stopped.
                SD.end();
                ok = mountCard() && logFile.start(Mount);
                if (ok) {
                    lastSync = millis();
                    reply(State::Recording);
                }
            } else if (logFile.active()) {
                if (item.kind == Kind::Stop) {
                    ok = logFile.finish();
                    if (ok) reply(State::Ready);
                } else {
                    ok = logFile.append(item);
                }
            }
        }
        if (ok && logFile.active() && millis() - lastSync >= 1000) {
            ok = logFile.sync();
            lastSync = millis();
        }
        if (!ok) {
            if (logFile.active()) logFile.finish();
            reply(State::SdError);
            // Discard residual frames until the next Start command.
        }
    }
}

// UART0 goes to the CP2102. A slow serial link must never delay CAN or SD.
void usbWorker(void *) {
    for (;;) {
        Status s;
        if (xQueueReceive(updates, &s, 0)) {
            Serial.printf("@1,%lu,%s,%u,500,%u,%u,%u,%u,%u\n", millis(),
                          names[(unsigned)s.state], s.file, s.received, s.canLost,
                          s.sdLost, s.usbLost, s.errors);
        }
        Frame frame;
        if (xQueueReceive(usbQueue, &frame, pdMS_TO_TICKS(10))) {
            char line[MaxLine];
            size_t len = formatFrame(frame, line);
            Serial.write((const uint8_t *)line, len);
        }
    }
}

void controls(uint32_t now) {
    Reply response;
    if (xQueueReceive(replies, &response, 0)) {
        status.state = response.state;
        status.file = response.file;
        stopPending = false;
        if (status.state == State::Recording) sessionLoss = false;
    }
    Frame command{};
    if (button.update(digitalRead(Button) == LOW, now)) {
        if (status.state == State::Recording) {
            status.state = State::Stopping;
            stopPending = true;
        } else if (status.state == State::Ready || status.state == State::SdError) {
            command.kind = Kind::Start;
            if (xQueueSend(diskQueue, &command, 0)) status.state = State::Starting;
        }
    }
    if (stopPending) {
        command.kind = Kind::Stop;
        if (xQueueSend(diskQueue, &command, 0)) stopPending = false;
    }
}

void display(uint32_t now) {
    bool red = false, green = false;
    switch (status.state) {
        case State::Ready: green = true; break;
        case State::Recording:
            red = true;
            green = sessionLoss && (now / 125) % 2;
            break;
        case State::SdError: red = (now / 250) % 2; break;
        case State::CanError: red = green = (now / 250) % 2; break;
        default: green = (now / 125) % 2; break;
    }
    digitalWrite(Red, red ? LOW : HIGH);
    digitalWrite(Green, green ? LOW : HIGH);
}

void capture() {
    twai_message_t msg;
    // Wake on the first frame instead of polling in 1 ms bursts. Bound each
    // pass so button polling and status still run on a busy bus.
    for (unsigned i = 0; i < 32; ++i) {
        if (twai_receive(&msg, i == 0 ? pdMS_TO_TICKS(1) : 0) != ESP_OK) break;
        Frame frame{};
        frame.us = esp_timer_get_time();
        frame.id = msg.identifier;
        frame.extended = msg.extd;
        frame.remote = msg.rtr;
        frame.dlc = msg.data_length_code;
        memcpy(frame.data, msg.data, sizeof(frame.data));
        ++status.received;
        if (status.state == State::Recording && !xQueueSend(diskQueue, &frame, 0)) {
            ++status.sdLost;
            sessionLoss = true;
        }
        if (!xQueueSend(usbQueue, &frame, 0)) ++status.usbLost;
    }
}

void publish() {
    twai_status_info_t info{};
    if (twai_get_status_info(&info) == ESP_OK) {
        unsigned lost = info.rx_missed_count + info.rx_overrun_count;
        if (lost != status.canLost && status.state == State::Recording) sessionLoss = true;
        status.canLost = lost;
        status.errors = info.bus_error_count;
    }
    xQueueOverwrite(updates, &status);
}
} // namespace

void setup() {
    pinMode(Button, INPUT_PULLUP);
    pinMode(Red, OUTPUT);
    pinMode(Green, OUTPUT);
    pinMode(Can2Cs, OUTPUT);
    digitalWrite(Can2Cs, HIGH);
    pinMode(SdCs, OUTPUT);
    digitalWrite(SdCs, HIGH);
    Serial.setTxBufferSize(1024);
    Serial.begin(Baud);
    diskQueue = xQueueCreate(2048, sizeof(Frame));
    replies = xQueueCreate(4, sizeof(Reply));
    usbQueue = xQueueCreate(128, sizeof(Frame));
    updates = xQueueCreate(1, sizeof(Status));
    if (!diskQueue || !replies || !usbQueue || !updates ||
        xTaskCreatePinnedToCore(usbWorker, "usb", 4096, nullptr, 1, nullptr, 0) != pdPASS ||
        !startCan() ||
        xTaskCreatePinnedToCore(diskWorker, "sd", 6144, nullptr, 2, nullptr, 0) != pdPASS) {
        status.state = State::CanError; // fatal initialization failure
    }
}

void loop() {
    static uint32_t lastUpdate = 0;
    static State previous = State::Boot;
    uint32_t now = millis();
    if (status.state != State::CanError) {
        controls(now);
        capture();
    } else {
        delay(10);
    }
    if (updates && (now - lastUpdate >= 500 || previous != status.state)) {
        publish();
        lastUpdate = now;
        previous = status.state;
    }
    display(now);
}
