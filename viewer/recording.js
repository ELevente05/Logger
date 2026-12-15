"use strict";

// Read the logger's ASCII CSV one block at a time, including partial lines at
// block boundaries. A long drive must not require one JS object per CAN frame.
const Recording = (() => {
  const T = typeof module === "undefined" ? Telemetry : require("./protocol.js");
  const header = "time_us,id_hex,extended,rtr,dlc,data_hex";
  const blockSize = 256 * 1024;

  async function* blocks(file, onProgress) {
    let pending = "", first = true, previous = -1;
    for (let start = 0; start < file.size; start += blockSize) {
      const end = Math.min(file.size, start + blockSize);
      const lines = (pending + await file.slice(start, end).text()).split("\n");
      pending = end === file.size ? "" : lines.pop();
      if (pending.length > 256) throw Error("Line too long. Select an SD log CSV.");
      const packets = [];
      let skipped = 0;
      for (let line of lines) {
        line = line.trim();
        if (!line) continue;
        if (first) {
          if (line !== header) throw Error("Expected an SD log with the time_us header.");
          first = false;
          continue;
        }
        const packet = T.parseLine(line);
        if (!packet || packet.state || !Number.isSafeInteger(+packet.time)) {
          skipped++;
          continue;
        }
        if (+packet.time < previous) throw Error("Time went backwards. Open one recording at a time.");
        previous = +packet.time;
        packets.push(packet);
      }
      onProgress?.(end / file.size);
      yield {packets, skipped};
    }
  }

  class Log {
    static async open(file, progress) {
      const log = new Log();
      log.file = file;
      log.count = log.skipped = 0;
      for await (const {packets, skipped} of blocks(file, progress)) {
        log.skipped += skipped;
        if (!packets.length) continue;
        if (!log.count) log.start = +packets[0].time / 1000;
        log.end = +packets.at(-1).time / 1000;
        log.count += packets.length;
      }
      if (!log.count) throw Error("No valid CAN frames in this recording.");
      log.duration = log.end - log.start;
      log.rewind();
      return log;
    }
    rewind() {
      this.iterator = blocks(this.file);
      this.batch = [];
      this.pos = 0;
      this.time = this.start;
      this.done = false;
    }
    // Callers rebuild the analysis session when rewinding. The same frames
    // are always integrated exactly once, including at a seek boundary.
    async advance(target, accept, progress) {
      if (target < this.time) throw Error("Rewind before seeking backwards.");
      while (!this.done) {
        if (this.pos === this.batch.length) {
          const block = await this.iterator.next();
          if (block.done) {
            this.done = true;
            break;
          }
          this.batch = block.value.packets;
          this.pos = 0;
          progress?.(this.time);
          if (!this.batch.length) continue;
        }
        const packet = this.batch[this.pos];
        const time = +packet.time / 1000;
        if (time > target) break;
        this.time = time;
        accept(packet);
        this.pos++;
      }
      this.time = Math.min(target, this.end);
    }
  }
  return {Log, header};
})();
if (typeof module !== "undefined") module.exports = Recording;
