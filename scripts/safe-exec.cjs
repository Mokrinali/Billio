// Some Windows computers (organisation security rules) do not let Node start cmd.exe. Node then throws
// at once from child_process.exec instead of reporting the error to the callback, and tools that run
// an optional shell command (Vite checks network drives with "net use") crash on start.
// This turns that throw into the ordinary callback error, which those tools already handle.
// Harmless where cmd.exe is allowed. Loaded with: node --require scripts/safe-exec.cjs
const childProcess = require('node:child_process');
const originalExec = childProcess.exec;

childProcess.exec = function exec(command, options, callback) {
  try {
    return originalExec.apply(this, arguments);
  } catch (error) {
    const done = typeof options === 'function' ? options : callback;
    if (typeof done === 'function') process.nextTick(done, error, '', '');
    // A stand-in for the child process object, enough for callers that attach listeners.
    return { on() { return this; }, once() { return this; }, kill() {}, stdout: null, stderr: null, pid: undefined };
  }
};
