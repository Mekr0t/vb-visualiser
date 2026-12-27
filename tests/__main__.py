"""Every test on one machine, without taking it over.

  python -m tests [--jobs N] [word ...]    words select the tests whose id contains any of them
"""
import argparse
import ctypes
import os
import re
import signal
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

from tests.browser import launch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / '.github'))
from ci_tests import WEIGHTS, discover  # noqa: E402

RENDERER = """()=>{
  const gl=document.createElement('canvas').getContext('webgl');
  if(!gl) return 'no WebGL';
  const info=gl.getExtension('WEBGL_debug_renderer_info');
  return gl.getParameter(info?info.UNMASKED_RENDERER_WEBGL:gl.RENDERER);
}"""
SOFTWARE = re.compile('SwiftShader|llvmpipe|Basic Render|no WebGL', re.I)
# unittest passes a run with skipped tests; here, as in CI, it fails.
SKIPPED = re.compile(r'^(OK|FAILED) \(.*skipped=', re.M)


def contain():
    """Below normal priority for this process and everything it starts.

    On Windows a job holds them there, as Chrome raises the priority of its own processes,
    and ends every one of them when this process ends, however it ends.
    """
    if os.name != 'nt':
        return os.nice(10)
    from ctypes import wintypes

    class Basic(ctypes.Structure):
        _fields_ = [('process_time', ctypes.c_int64), ('job_time', ctypes.c_int64), ('flags', wintypes.DWORD),
                    ('min_set', ctypes.c_size_t), ('max_set', ctypes.c_size_t), ('processes', wintypes.DWORD),
                    ('affinity', ctypes.c_size_t), ('priority', wintypes.DWORD), ('scheduling', wintypes.DWORD)]

    class Extended(ctypes.Structure):
        _fields_ = [('basic', Basic), ('io', ctypes.c_uint64 * 6), ('memory', ctypes.c_size_t * 4)]

    kernel = ctypes.WinDLL('kernel32', use_last_error=True)
    kernel.CreateJobObjectW.restype = kernel.GetCurrentProcess.restype = wintypes.HANDLE
    kernel.SetInformationJobObject.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD]
    kernel.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
    # The handle is left open on purpose: closing it, as the exit of this process does, ends the job.
    job = kernel.CreateJobObjectW(None, None)
    limits = Extended(Basic(flags=0x20 | 0x2000, priority=subprocess.BELOW_NORMAL_PRIORITY_CLASS))
    # 9: JobObjectExtendedLimitInformation; the flags: PRIORITY_CLASS and KILL_ON_JOB_CLOSE.
    if not (job and kernel.SetInformationJobObject(job, 9, ctypes.byref(limits), ctypes.sizeof(limits))
            and kernel.AssignProcessToJobObject(job, kernel.GetCurrentProcess())):
        raise ctypes.WinError(ctypes.get_last_error())


def queued():
    """(name, command) of every test, longest first."""
    fast, browser = discover()
    weight = lambda test: WEIGHTS.get(test.id().rsplit('.', 1)[-1], 1)
    ordered = sorted(browser, key=lambda test: (-weight(test), test.id())) + fast
    tests = [(test.id(), [sys.executable, '-m', 'unittest', test.id()]) for test in ordered]
    scripts = sorted((ROOT / 'tests').glob('test_*.mjs'))
    return tests + [(f'tests/{path.name}', ['node', str(path)]) for path in scripts]


def show_gpu():
    with sync_playwright() as pw:
        browser = launch(pw)
        try:
            renderer = browser.new_page().evaluate(RENDERER)
        finally:
            browser.close()
    print('Browser draws with:', renderer)
    if SOFTWARE.search(renderer):
        print('WARNING: that is software drawing. The tests will be slow and use every core.')


def run(queue, jobs):
    """Runs up to `jobs` at a time and returns (name, output) of those that did not pass."""
    total, done, running, failures = len(queue), 0, {}, []
    env = {**os.environ, 'PYTHONIOENCODING': 'utf-8'}
    try:
        while queue or running:
            while queue and len(running) < jobs:
                name, command = queue.pop(0)
                log = tempfile.TemporaryFile()
                # A session of its own elsewhere, so the whole group can be stopped.
                process = subprocess.Popen(command, cwd=ROOT, env=env, stdin=subprocess.DEVNULL, stdout=log,
                                           stderr=subprocess.STDOUT, start_new_session=True)
                running[process] = name, log, time.monotonic()
            time.sleep(.1)
            for process in [process for process in running if process.poll() is not None]:
                name, log, started = running.pop(process)
                log.seek(0)
                output = log.read().decode('utf-8', 'replace').replace('\r\n', '\n')
                log.close()
                verdict = 'FAIL' if process.returncode else 'SKIP' if SKIPPED.search(output) else 'ok'
                if verdict != 'ok':
                    failures.append((name, output))
                done += 1
                print(f'{done:3}/{total} {verdict:4} {time.monotonic() - started:6.1f} s  {name}', flush=True)
    finally:
        # On Windows the job does this as the process exits.
        if os.name != 'nt':
            for process in running:
                os.killpg(process.pid, signal.SIGKILL)
    return failures


def main():
    parser = argparse.ArgumentParser(prog='python -m tests', description='Runs the tests.')
    parser.add_argument('--jobs', type=int, default=4, help='test processes at a time (default 4)')
    parser.add_argument('words', nargs='*', help='run only the tests whose id contains any of these')
    args = parser.parse_args()
    if args.jobs < 1:
        parser.error('--jobs must be at least 1')
    sys.stdout.reconfigure(errors='replace')
    queue = [(name, command) for name, command in queued()
             if not args.words or any(word in name for word in args.words)]
    if not queue:
        sys.exit('No test matches: ' + ' '.join(args.words))
    contain()
    count, started = len(queue), time.monotonic()
    try:
        show_gpu()
        failures = run(queue, args.jobs)
    except KeyboardInterrupt:
        sys.exit('Interrupted, the tests are stopped.')
    for name, output in failures:
        print(f'\n{"=" * 70}\n{name}\n{output.rstrip()}')
    print(f'\n{count - len(failures)} passed, {len(failures)} failed or skipped, '
          f'{time.monotonic() - started:.0f} s')
    sys.exit(bool(failures))


if __name__ == '__main__':
    main()
