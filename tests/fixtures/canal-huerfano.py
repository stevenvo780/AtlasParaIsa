"""Recoge al Python que queda a cargo del supervisor cuando se mata Node."""
import ctypes
import os
import signal
import subprocess
import sys
import time

PR_SET_CHILD_SUBREAPER = 36
if ctypes.CDLL(None, use_errno=True).prctl(PR_SET_CHILD_SUBREAPER, 1, 0, 0, 0) != 0:
    raise OSError(os.strerror(ctypes.get_errno()))

motor = subprocess.run(sys.argv[1:], stdout=subprocess.PIPE, text=True, timeout=30)
assert motor.returncode == -signal.SIGKILL, motor.returncode
servidor = int(motor.stdout)
fin = time.monotonic() + 5
while time.monotonic() < fin:
    recogido, estado = os.waitpid(servidor, os.WNOHANG)
    if recogido:
        assert os.WIFSIGNALED(estado) and os.WTERMSIG(estado) == signal.SIGKILL, estado
        print(recogido)
        break
    time.sleep(0.02)
else:
    os.kill(servidor, signal.SIGKILL)
    os.waitpid(servidor, 0)
    raise AssertionError('El servidor GPU bloqueado sobrevivió a la muerte de Node.')
