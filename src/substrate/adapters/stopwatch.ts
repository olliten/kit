export interface Stopwatch {
  now(): number;
  pause(ms: number): void;
}

const pauses = new Int32Array(new SharedArrayBuffer(4));

export const stopwatch: Stopwatch = {
  now: () => performance.now(),
  pause: (ms) => void Atomics.wait(pauses, 0, 0, ms),
};
