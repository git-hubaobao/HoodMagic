"""Read only the Windows security attributes of one isolated test renderer."""
import ctypes as c
from ctypes import wintypes as w
import json
import sys


def bind(lib, name, result, *parameters):
    function = getattr(lib, name)
    function.restype, function.argtypes = result, parameters
    return function


kernel = c.WinDLL('kernel32', use_last_error=True)
security = c.WinDLL('advapi32', use_last_error=True)
open_process = bind(kernel, 'OpenProcess', w.HANDLE, w.DWORD, w.BOOL, w.DWORD)
close = bind(kernel, 'CloseHandle', w.BOOL, w.HANDLE)
times = bind(kernel, 'GetProcessTimes', w.BOOL, w.HANDLE, *([c.POINTER(w.FILETIME)] * 4))
wait = bind(kernel, 'WaitForSingleObject', w.DWORD, w.HANDLE, w.DWORD)
in_job = bind(kernel, 'IsProcessInJob', w.BOOL, w.HANDLE, w.HANDLE, c.POINTER(w.BOOL))
open_token = bind(security, 'OpenProcessToken', w.BOOL, w.HANDLE, w.DWORD, c.POINTER(w.HANDLE))
get_info = bind(security, 'GetTokenInformation', w.BOOL, w.HANDLE, c.c_int, w.LPVOID, w.DWORD, c.POINTER(w.DWORD))


def require(value):
    if not value:
        raise c.WinError(c.get_last_error())
    return value


def flag(token, kind):
    result, length = w.DWORD(), w.DWORD()
    require(get_info(token, kind, c.byref(result), c.sizeof(result), c.byref(length)))
    if length.value not in (1, c.sizeof(result)):
        raise ValueError(f'Unexpected token attribute length {kind} = {length.value}')
    return bool(result.value)


def created(process):
    fields = [w.FILETIME() for _ in range(4)]
    require(times(process, *(c.byref(field) for field in fields)))
    # A decimal string preserves all 100 ns units through JSON and JavaScript.
    return str((fields[0].dwHighDateTime << 32) | fields[0].dwLowDateTime)


def released(pid, creation):
    process = open_process(0x1000 | 0x100000, False, pid)  # query and SYNCHRONIZE
    if not process and c.get_last_error() == 87:  # ERROR_INVALID_PARAMETER, no such PID
        return True
    require(process)
    try:
        return created(process) != creation or wait(process, 5000) == 0
    finally:
        close(process)


def inspect(pid):
    process = require(open_process(0x1000, False, pid))  # PROCESS_QUERY_LIMITED_INFORMATION
    token, job = w.HANDLE(), w.BOOL()
    try:
        require(in_job(process, None, c.byref(job)))
        require(open_token(process, 0x0008, c.byref(token)))  # TOKEN_QUERY
        return {'created': created(process), 'jobMember': bool(job.value), 'hasRestrictions': flag(token, 21),
                'appContainer': flag(token, 29)}  # TokenHasRestrictions, TokenIsAppContainer
    finally:
        if token:
            close(token)
        close(process)


pid = int(sys.argv[1])
print(json.dumps(released(pid, sys.argv[2]) if len(sys.argv) == 3 else inspect(pid)))
