"""Windows AppContainer launcher. No network capabilities; one process in a kill-on-close job.

Only the reviewed public runtime cache gets read/execute access. Each invocation has a new
AppContainer SID and writable home. The launcher is trusted; customer input is never code/argv.
"""
import ctypes as C
from ctypes import wintypes as W
import json
import os
from pathlib import Path
import subprocess
import sys
import threading
import uuid

K = C.WinDLL("kernel32", use_last_error=True)
U = C.WinDLL("userenv", use_last_error=True)
A = C.WinDLL("advapi32", use_last_error=True)
SIZE = C.c_size_t
PTR = C.c_void_p

class SA(C.Structure):
    _fields_ = [("nLength", W.DWORD), ("lpSecurityDescriptor", PTR), ("bInheritHandle", W.BOOL)]
class STARTUP(C.Structure):
    _fields_ = [("cb", W.DWORD), ("lpReserved", W.LPWSTR), ("lpDesktop", W.LPWSTR), ("lpTitle", W.LPWSTR),
                ("dwX", W.DWORD), ("dwY", W.DWORD), ("dwXSize", W.DWORD), ("dwYSize", W.DWORD),
                ("dwXCountChars", W.DWORD), ("dwYCountChars", W.DWORD), ("dwFillAttribute", W.DWORD),
                ("dwFlags", W.DWORD), ("wShowWindow", W.WORD), ("cbReserved2", W.WORD), ("lpReserved2", PTR),
                ("hStdInput", W.HANDLE), ("hStdOutput", W.HANDLE), ("hStdError", W.HANDLE)]
class STARTUPEX(C.Structure):
    _fields_ = [("StartupInfo", STARTUP), ("lpAttributeList", PTR)]
class PROCESS(C.Structure):
    _fields_ = [("hProcess", W.HANDLE), ("hThread", W.HANDLE), ("dwProcessId", W.DWORD), ("dwThreadId", W.DWORD)]
class CAPS(C.Structure):
    _fields_ = [("AppContainerSid", PTR), ("Capabilities", PTR), ("CapabilityCount", W.DWORD), ("Reserved", W.DWORD)]
class BASIC_LIMIT(C.Structure):
    _fields_ = [("PerProcessUserTimeLimit", C.c_longlong), ("PerJobUserTimeLimit", C.c_longlong), ("LimitFlags", W.DWORD),
                ("MinimumWorkingSetSize", SIZE), ("MaximumWorkingSetSize", SIZE), ("ActiveProcessLimit", W.DWORD),
                ("Affinity", SIZE), ("PriorityClass", W.DWORD), ("SchedulingClass", W.DWORD)]
class IO_COUNTERS(C.Structure):
    _fields_ = [(x, C.c_ulonglong) for x in ("ReadOperationCount", "WriteOperationCount", "OtherOperationCount", "ReadTransferCount", "WriteTransferCount", "OtherTransferCount")]
class EXTENDED_LIMIT(C.Structure):
    _fields_ = [("BasicLimitInformation", BASIC_LIMIT), ("IoInfo", IO_COUNTERS), ("ProcessMemoryLimit", SIZE),
                ("JobMemoryLimit", SIZE), ("PeakProcessMemoryUsed", SIZE), ("PeakJobMemoryUsed", SIZE)]

def signatures():
    K.CreatePipe.argtypes = [C.POINTER(W.HANDLE), C.POINTER(W.HANDLE), C.POINTER(SA), W.DWORD]
    K.SetHandleInformation.argtypes = [W.HANDLE, W.DWORD, W.DWORD]
    K.CloseHandle.argtypes = [W.HANDLE]
    K.InitializeProcThreadAttributeList.argtypes = [PTR, W.DWORD, W.DWORD, C.POINTER(SIZE)]
    K.UpdateProcThreadAttribute.argtypes = [PTR, W.DWORD, SIZE, PTR, SIZE, PTR, PTR]
    K.DeleteProcThreadAttributeList.argtypes = [PTR]
    K.CreateProcessW.argtypes = [W.LPCWSTR, W.LPWSTR, PTR, PTR, W.BOOL, W.DWORD, PTR, W.LPCWSTR, C.POINTER(STARTUPEX), C.POINTER(PROCESS)]
    K.CreateJobObjectW.argtypes = [PTR, W.LPCWSTR]; K.CreateJobObjectW.restype = W.HANDLE
    K.SetInformationJobObject.argtypes = [W.HANDLE, C.c_int, PTR, W.DWORD]
    K.AssignProcessToJobObject.argtypes = [W.HANDLE, W.HANDLE]
    K.ResumeThread.argtypes = [W.HANDLE]
    K.WaitForSingleObject.argtypes = [W.HANDLE, W.DWORD]
    K.GetExitCodeProcess.argtypes = [W.HANDLE, C.POINTER(W.DWORD)]
    K.TerminateProcess.argtypes = [W.HANDLE, W.UINT]
    U.CreateAppContainerProfile.argtypes = [W.LPCWSTR, W.LPCWSTR, W.LPCWSTR, PTR, W.DWORD, C.POINTER(PTR)]
    U.DeleteAppContainerProfile.argtypes = [W.LPCWSTR]
    A.ConvertSidToStringSidW.argtypes = [PTR, C.POINTER(W.LPWSTR)]
    A.FreeSid.argtypes = [PTR]
    K.LocalFree.argtypes = [PTR]

def checked(result, operation):
    if not result:
        raise RuntimeError(operation + ":" + str(C.get_last_error()))
    return result

def run(cache, home, worker, request, denied_paths, timeout=45):
    signatures()
    cache, home = Path(cache).resolve(strict=True), Path(home).resolve(strict=True)
    if home.parent.name != "runs" or home.parent.parent != cache.parent:
        raise RuntimeError("UNSAFE_SANDBOX_HOME")
    name = "NBD.Commerce." + uuid.uuid4().hex
    sid, sid_text = PTR(), W.LPWSTR()
    hr = U.CreateAppContainerProfile(name, name, "NBD isolated dry-run commerce", None, 0, C.byref(sid))
    if hr != 0: raise RuntimeError("APP_CONTAINER_CREATE_FAILED:" + str(hr))
    handles = []
    attrs = None
    process = PROCESS()
    job = None
    try:
        checked(A.ConvertSidToStringSidW(sid, C.byref(sid_text)), "SID_STRING")
        # No credentials/source directories outside this dedicated runtime are granted.
        permission = "*" + sid_text.value + ":(OI)(CI)M"
        subprocess.run(["icacls", str(home), "/grant:r", permission, "/Q"], check=True, capture_output=True, creationflags=0x08000000)
        subprocess.run(["icacls", str(home), "/setintegritylevel", "(OI)(CI)L", "/Q"], check=True, capture_output=True, creationflags=0x08000000)
        (home / "request.json").write_text(json.dumps({"request": request, "denied_paths": denied_paths}), encoding="utf-8")
        security = SA(C.sizeof(SA), None, True)
        in_r, in_w, out_r, out_w, err_r, err_w = [W.HANDLE() for _ in range(6)]
        for read, write in [(in_r, in_w), (out_r, out_w), (err_r, err_w)]:
            checked(K.CreatePipe(C.byref(read), C.byref(write), C.byref(security), 0), "PIPE")
            handles.extend([read.value, write.value])
        for handle in [in_w, out_r, err_r]: checked(K.SetHandleInformation(handle, 1, 0), "PIPE_INHERITANCE")
        size = SIZE()
        K.InitializeProcThreadAttributeList(None, 2, 0, C.byref(size))
        attrs = C.create_string_buffer(size.value)
        checked(K.InitializeProcThreadAttributeList(attrs, 2, 0, C.byref(size)), "ATTR_INIT")
        caps = CAPS(sid, None, 0, 0)
        checked(K.UpdateProcThreadAttribute(attrs, 0, 0x00020009, C.byref(caps), C.sizeof(caps), None, None), "APP_CONTAINER_ATTRIBUTE")
        inherited = (W.HANDLE * 3)(in_r.value, out_w.value, err_w.value)
        checked(K.UpdateProcThreadAttribute(attrs, 0, 0x00020002, inherited, C.sizeof(inherited), None, None), "HANDLE_ATTRIBUTE")
        startup = STARTUPEX()
        startup.StartupInfo.cb = C.sizeof(STARTUPEX)
        startup.StartupInfo.dwFlags = 0x100
        startup.StartupInfo.hStdInput, startup.StartupInfo.hStdOutput, startup.StartupInfo.hStdError = in_r, out_w, err_w
        startup.lpAttributeList = C.cast(attrs, PTR)
        job = checked(K.CreateJobObjectW(None, None), "JOB_CREATE")
        limits = EXTENDED_LIMIT()
        limits.BasicLimitInformation.LimitFlags = 0x2000 | 0x8 | 0x100  # kill on close, one process, process memory
        limits.BasicLimitInformation.ActiveProcessLimit = 1
        limits.ProcessMemoryLimit = 1024 * 1024 * 1024
        checked(K.SetInformationJobObject(job, 9, C.byref(limits), C.sizeof(limits)), "JOB_LIMITS")
        python = cache / "python" / "python.exe"
        worker = Path(worker).resolve(strict=True)
        if worker.parent != cache / "workers" or not worker.name.startswith("worker-"):
            raise RuntimeError("UNSAFE_SANDBOX_WORKER")
        command = C.create_unicode_buffer(subprocess.list2cmdline([str(python), "-I", "-S", str(worker), str(home)]))
        env = {"SystemRoot": os.environ.get("SystemRoot", r"C:\Windows"), "WINDIR": os.environ.get("WINDIR", r"C:\Windows"),
               "HERMES_HOME": str(home), "USERPROFILE": str(home), "HOME": str(home), "APPDATA": str(home), "LOCALAPPDATA": str(home),
               "TEMP": str(home), "TMP": str(home), "PYTHONUTF8": "1", "PYTHONDONTWRITEBYTECODE": "1", "OMP_NUM_THREADS": "1",
               "HERMES_NBD_ISOLATED": "1"}
        block = C.create_unicode_buffer("\0".join(k + "=" + v for k, v in sorted(env.items())) + "\0\0")
        checked(K.CreateProcessW(str(python), command, None, None, True, 0x00080000 | 0x08000000 | 0x400 | 0x4,
                               block, str(home), C.byref(startup), C.byref(process)), "SANDBOX_CREATE")
        checked(K.AssignProcessToJobObject(job, process.hProcess), "JOB_ASSIGN")
        for handle in [in_r.value, out_w.value, err_w.value]: K.CloseHandle(handle); handles.remove(handle)
        import msvcrt
        child_in = os.fdopen(msvcrt.open_osfhandle(in_w.value, 0), "w", encoding="utf-8", buffering=1); handles.remove(in_w.value)
        child_out = os.fdopen(msvcrt.open_osfhandle(out_r.value, 0), "r", encoding="utf-8"); handles.remove(out_r.value)
        child_err = os.fdopen(msvcrt.open_osfhandle(err_r.value, 0), "r", encoding="utf-8"); handles.remove(err_r.value)
        # Logs are intentionally discarded, never forwarded with arbitrary third-party error content.
        def drain():
            for _ in child_err: pass
        threading.Thread(target=drain, daemon=True).start()
        def relay():
            for line in sys.stdin:
                if len(line) > 131072: break
                try: child_in.write(line); child_in.flush()
                except (OSError, ValueError): break
        threading.Thread(target=relay, daemon=True).start()
        timer = threading.Timer(timeout, lambda: K.TerminateProcess(process.hProcess, 124)); timer.start()
        try:
            K.ResumeThread(process.hThread)
            for line in child_out:
                if len(line) > 131072: raise RuntimeError("SANDBOX_OUTPUT_LIMIT")
                # Only the worker's framed protocol, never its application logs.
                json.loads(line)
                sys.stdout.write(line); sys.stdout.flush()
            K.WaitForSingleObject(process.hProcess, 5000)
            code = W.DWORD(); K.GetExitCodeProcess(process.hProcess, C.byref(code))
            if code.value: raise RuntimeError("SANDBOX_EXIT:" + str(code.value))
        finally:
            timer.cancel(); child_in.close(); child_out.close(); child_err.close()
    finally:
        if job: K.CloseHandle(job)
        if process.hThread: K.CloseHandle(process.hThread)
        if process.hProcess: K.CloseHandle(process.hProcess)
        for handle in handles: K.CloseHandle(handle)
        if attrs is not None: K.DeleteProcThreadAttributeList(attrs)
        if sid_text: K.LocalFree(C.cast(sid_text, PTR))
        if sid: A.FreeSid(sid)
        U.DeleteAppContainerProfile(name)

if __name__ == "__main__":
    try:
        initial = json.loads(sys.stdin.readline())
        run(initial["cache"], initial["home"], initial["worker"], initial.get("request", {}), initial.get("denied_paths", []))
    except Exception as exc:
        # No raw exceptions, paths, credentials or imported-library logs in the protocol.
        print(json.dumps({"type": "sandbox_error", "code": str(exc) if str(exc).startswith(("APP_CONTAINER_", "SANDBOX_", "JOB_", "PIPE", "ATTR_", "HANDLE_", "SID_", "UNSAFE_")) else type(exc).__name__}), flush=True)
        sys.exit(1)
