#!/usr/bin/env python3
# Virtuelle 5-Tasten-Maus über /dev/uinput (nur Test-VM). Befehle zeilenweise auf stdin:
#   p BTN | d BTN | u BTN   drücken+loslassen / drücken / loslassen   m dx dy   bewegen   w n   Rad (n Rasten, + = hoch)
import fcntl, os, struct, sys, time
BTN = {'left': 0x110, 'right': 0x111, 'middle': 0x112, 'side': 0x113, 'extra': 0x114}
EV_SYN, EV_KEY, EV_REL = 0, 1, 2
fd = os.open('/dev/uinput', os.O_WRONLY | os.O_NONBLOCK)
io = lambda nr, v: fcntl.ioctl(fd, 0x40045500 | nr, v)
io(100, EV_KEY); io(100, EV_REL)
for b in BTN.values(): io(101, b)
for r in (0, 1, 8, 11): io(102, r)
name = b'Cherry GmbH Wireless Dongle Mouse (Test)'
os.write(fd, name.ljust(80, b'\0') + struct.pack('<HHHHi', 3, 0x046a, 0x0702, 1, 0) + b'\0' * (4 * 64 * 4))
fcntl.ioctl(fd, 0x5501)
def ev(t, c, v): os.write(fd, struct.pack('<qqHHi', 0, 0, t, c, v))
def syn(): ev(EV_SYN, 0, 0)
time.sleep(1.5); print('bereit', flush=True)
for line in sys.stdin:
    a = line.split()
    if not a: continue
    if a[0] in 'pd': ev(EV_KEY, BTN[a[1]], 1); syn()
    if a[0] == 'p': time.sleep(0.06)
    if a[0] in 'pu': ev(EV_KEY, BTN[a[1]], 0); syn()
    if a[0] == 'm': ev(EV_REL, 0, int(a[1])); ev(EV_REL, 1, int(a[2])); syn()
    if a[0] == 'w':
        n = int(a[1])
        for _ in range(abs(n)): ev(EV_REL, 8, 1 if n > 0 else -1); ev(EV_REL, 11, 120 if n > 0 else -120); syn(); time.sleep(0.03)
    print('ok', flush=True)
