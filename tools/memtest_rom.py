#!/usr/bin/env python3
"""Speichertest: Original-ROM, bei der NUR der Heap-Start um N KB nach oben geschoben ist (wie durch den Online-Patch),
sonst unverändert (kein Netzcode). Damit lässt sich im normalen DS-Mehrspieler (melonDS lokal) prüfen, ob dem Spiel
der Speicher fehlt.
Nutzung: memtest_rom.py <original.nds> <ausgabe.nds> <KB>"""
import os, struct, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'launcher', 'core'))
from blzlib import blz

src, out, kb = sys.argv[1], sys.argv[2], int(sys.argv[3])
BASE = 0x02000000
rom = bytearray(open(src, 'rb').read())
assert rom[0x0C:0x10] == b'B6OP', 'erwartet Cars Race-O-Rama EU (B6OP)'
rd = lambda b, o: struct.unpack_from('<I', b, o)[0]
a9off, a9size = rd(rom, 0x20), rd(rom, 0x2C)
a9 = bytearray(blz(bytes(rom[a9off:a9off + a9size])))
A = lambda a: a - BASE
assert rd(a9, A(0x0209C560)) == 0x021147E0, 'Heap-Literal nicht gefunden'
arena = (0x021147E0 + kb * 1024 + 0x1F) & ~0x1F
struct.pack_into('<I', a9, A(0x0209C560), arena)
mp = rd(a9, A(0x02000928))
struct.pack_into('<I', a9, A(mp + 0x14), 0)          # unkomprimiert
new_off = 0x01F00000
footer = bytes(rom[a9off + a9size:a9off + a9size + 12])
assert footer[:4] == bytes.fromhex('2106c0de')
blob = bytes(a9) + footer
assert new_off + len(blob) <= len(rom)
rom[new_off:new_off + len(blob)] = blob
struct.pack_into('<I', rom, 0x20, new_off)
struct.pack_into('<I', rom, 0x2C, len(a9))
struct.pack_into('<I', rom, 0x80, new_off + len(blob))
crc = 0xFFFF
for b in rom[:0x15E]:
    crc ^= b
    for _ in range(8): crc = (crc >> 1) ^ 0xA001 if crc & 1 else crc >> 1
struct.pack_into('<H', rom, 0x15E, crc)
open(out, 'wb').write(rom)
print(f'OK: Heap-Start {arena:#x} (+{kb} KB) -> {out}')
