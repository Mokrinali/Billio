// Some Windows computers (organisation security rules) do not let Node start cmd.exe. Node then throws
// at once from child_process.exec instead of reporting the error to the callback, and tools that run
// an optional shell command (Vite checks network drives with "net use") crash on start.
// This turns that throw into the ordinary callback error, which those tools already handle.
// Where cmd.exe is allowed nothing changes: the original exec runs, and util.promisify(exec) still
// gives { stdout, stderr }. Loaded with: node --require scripts/safe-exec.cjs
const childProcess = require('node:child_process');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const util = require('node:util');
const originalExec = childProcess.exec;

/** What exec returns when the process could not even start: a child that has already failed. */
function failedChild(error) {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.stdin = new PassThrough();
  child.pid = undefined;
  child.kill = () => false;
  process.nextTick(() => {
    child.stdout.end();
    child.stderr.end();
    if (child.listenerCount('error') > 0) child.emit('error', error);
  });
  return child;
}

function exec(command, options, callback) {
  try {
    return originalExec.apply(this, arguments);
  } catch (error) {
    const done = typeof options === 'function' ? options : callback;
    if (typeof done === 'function') process.nextTick(done, error, '', '');
    return failedChild(error);
  }
}

// util.promisify(exec) must keep resolving to { stdout, stderr }, as with the original.
exec[util.promisify.custom] = (command, options) =>
  new Promise((resolve, reject) => {
    exec(command, options, (error, stdout, stderr) => {
      if (error) {
        error.stdout = stdout;
        error.stderr = stderr;
        reject(error);
      } else resolve({ stdout, stderr });
    });
  });

childProcess.exec = exec;
