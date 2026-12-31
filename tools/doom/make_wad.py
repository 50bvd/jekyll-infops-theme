#!/usr/bin/env python3
"""
make_wad.py — episode 1 of Freedoom: Phase 1, as a small IWAD for the web.

The full freedoom1.wad is 28 MB. This keeps what episode 1 can use:
  * maps E1M1–E1M9 (without E2–E4 the engine runs in "shareware" mode, which
    only offers episode 1);
  * wall textures used by those maps, plus the animated / switch partners the
    engine looks up, and only the patches those textures need (TEXTURE1 and
    PNAMES are rewritten);
  * the music of episode 1 and the menus; all sprites, flats, sounds, menus;
  * the demos recorded on episode 1 (DEMO1), for the three demo slots.
Identical lumps share their data. Output is gzip (reproducible, no timestamp).

usage: make_wad.py freedoom1.wad out.wad.gz
"""
import gzip
import re
import struct
import sys

src = open(sys.argv[1], 'rb').read()
magic, count, diroff = struct.unpack_from('<4sii', src)
assert magic == b'IWAD'
lumps = []
for i in range(count):
    pos, size, name = struct.unpack_from('<ii8s', src, diroff + 16 * i)
    lumps.append((name.rstrip(b'\0').decode('ascii').upper(), src[pos:pos + size]))
first = {}
for n, d in lumps:
    first.setdefault(n, d)

MAP_LUMPS = {'THINGS', 'LINEDEFS', 'SIDEDEFS', 'VERTEXES', 'SEGS', 'SSECTORS', 'NODES', 'SECTORS', 'REJECT', 'BLOCKMAP'}


def cstr(b):
    return b.split(b'\0')[0].decode('ascii').upper()


# ── textures used by the walls of episode 1 ──
used, cur = set(), ''
for n, d in lumps:
    if re.fullmatch(r'E\dM\d', n):
        cur = n
    elif n == 'SIDEDEFS' and cur.startswith('E1'):
        for off in range(0, len(d), 30):
            used.update(cstr(d[off + k:off + k + 8]) for k in (4, 12, 20))
used.discard('-')

pnames = [cstr(first['PNAMES'][4 + 8 * i:12 + 8 * i]) for i in range(struct.unpack_from('<i', first['PNAMES'])[0])]
tex = []                                    # (name, raw header, [(x, y, patch)])
for lump in ('TEXTURE1', 'TEXTURE2'):
    d = first.get(lump)
    if not d:
        continue
    for o in struct.unpack_from('<%di' % struct.unpack_from('<i', d)[0], d, 4):
        np = struct.unpack_from('<h', d, o + 20)[0]
        tex.append((cstr(d[o:o + 8]), d[o:o + 22],
                    [struct.unpack_from('<hhh', d, o + 22 + 10 * k) for k in range(np)]))
names = [t[0] for t in tex]

# switches come in pairs (SW1x ⇄ SW2x) and the engine requires those of its
# episode; animations use every texture between their first and last frame
keep = set(used) | {n for n in names if re.match(r'SW[12]', n)} | {'SKY1', names[0]}
ANIMS = [('BLODGR1', 'BLODGR4'), ('SLADRIP1', 'SLADRIP3'), ('BLODRIP1', 'BLODRIP4'), ('FIREWALA', 'FIREWALL'),
         ('GSTFONT1', 'GSTFONT3'), ('FIRELAV3', 'FIRELAVA'), ('FIREMAG1', 'FIREMAG3'), ('FIREBLU1', 'FIREBLU2'),
         ('ROCKRED1', 'ROCKRED3'), ('BFALL1', 'BFALL4'), ('SFALL1', 'SFALL4'), ('WFALL1', 'WFALL4'), ('DBRAIN1', 'DBRAIN4')]
for a, b in ANIMS:
    if a in names and b in names:
        frames = names[names.index(a):names.index(b) + 1]
        if keep & set(frames):
            keep |= set(frames)
missing = used - set(names)
assert not missing, missing

tex = [t for t in tex if t[0] in keep]
new_pnames, index = [], {}
for _, _, patches in tex:
    for _, _, p in patches:
        if p not in index:
            index[p] = len(new_pnames)
            new_pnames.append(pnames[p])
body, offs = b'', []
base = 4 + 4 * len(tex)
for _, head, patches in tex:
    offs.append(base + len(body))
    body += head + b''.join(struct.pack('<hhhhh', x, y, index[p], 1, 0) for x, y, p in patches)
texture1 = struct.pack('<i', len(tex)) + struct.pack('<%di' % len(offs), *offs) + body
pnames_lump = struct.pack('<i', len(new_pnames)) + b''.join(n.encode().ljust(8, b'\0') for n in new_pnames)

MUSIC = {'D_E1M%d' % i for i in range(1, 10)} | {'D_INTER', 'D_INTRO', 'D_INTROA', 'D_VICTOR'}
patch_set = set(new_pnames)

out, section, cur = [], '', ''
for n, d in lumps:
    if re.fullmatch(r'E\dM\d', n):
        cur = n
    elif n not in MAP_LUMPS:
        cur = ''
    if cur and not cur.startswith('E1'):
        continue
    if re.fullmatch(r'P\d?_START', n):
        section = 'P'
    elif re.fullmatch(r'P\d?_END', n):
        section = ''
    elif section == 'P' and n not in patch_set:
        continue
    if n.startswith('D_') and n not in MUSIC:
        continue
    if n == 'TEXTURE2' or n == 'DEMO4':
        continue
    if n in ('DEMO2', 'DEMO3'):
        d = first['DEMO1']
    elif n == 'TEXTURE1':
        d = texture1
    elif n == 'PNAMES':
        d = pnames_lump
    out.append((n, d))

blob, table, seen = bytearray(12), b'', {}
for n, d in out:
    if d not in seen:
        blob += b'\0' * (-len(blob) % 4)
        seen[d] = len(blob)
        blob += d
    table += struct.pack('<ii8s', seen[d] if d else 0, len(d), n.encode())
blob += b'\0' * (-len(blob) % 4)
struct.pack_into('<4sii', blob, 0, b'IWAD', len(out), len(blob))
wad = bytes(blob) + table
gz = gzip.compress(wad, 9, mtime=0)
open(sys.argv[2], 'wb').write(gz)
print('make_wad: %d textures, %d patches, %.1f MB, %.1f MB compressed' % (len(tex), len(patch_set), len(wad) / 1e6, len(gz) / 1e6))
