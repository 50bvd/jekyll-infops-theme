#!/usr/bin/env python3
"""
patch_doom.py — small source changes the browser build of doomgeneric needs.

  * the "melt" between screens becomes a step function: the original loops
    until it is finished, which would freeze the page (and skip the effect);
  * I_Quit / I_Error report to the page instead of ending the process;
  * settings are saved again (the port had disabled it), key bindings excepted:
    the page maps the keyboard;
  * engine limits raised (visplanes, drawsegs…): custom WADs hit them easily.

usage: patch_doom.py <copy of doomgeneric's sources>
Every replacement must match exactly once: a new upstream version fails loudly.
"""
import re
import sys
from pathlib import Path

src = Path(sys.argv[1])


def edit(name, *subs):
    p = src / name
    s = p.read_text(encoding='latin-1')
    for old, new in subs:
        s, n = re.subn(old, lambda m: new, s, flags=re.S)
        if n != 1:
            sys.exit('patch_doom: %s: %d matches for %r' % (name, n, old[:60]))
    p.write_text(s, encoding='latin-1')


edit('d_main.c',
     (r'void D_Display \(void\)\n\{', '''static boolean wiping;

/* infops: one step of the screen melt; false when none is running */
boolean D_WipeStep (void)
{
    if (!wiping)
        return false;
    if (wipe_ScreenWipe(wipe_Melt, 0, 0, SCREENWIDTH, SCREENHEIGHT, 1))
        wiping = false;
    M_Drawer ();
    I_FinishUpdate ();
    return true;
}

void D_Display (void)
{'''),
     (r'wipestart = I_GetTime \(\) - 1;\s+do\s+\{.*?\} while \(!done\);', 'wiping = true;   /* infops: D_WipeStep() does the rest */'))

edit('i_system.c',
     (r'// Run through all exit functions', 'M_SaveDefaults ();\n    web_exit (NULL);\n\n    // Run through all exit functions'),
     (r'// Shutdown\. Here might be other errors\.', 'web_exit (msgbuf);'),
     (r'#include "i_system.h"', '#include "i_system.h"\nvoid web_exit(const char *msg);\nvoid M_SaveDefaults(void);'))

edit('m_config.c',
     (r'(?<=static void SaveDefaultCollection\(default_collection_t \*collection\)\n\{\n)#if ORIGCODE', '#if 1'),
     (r'(?<=static void LoadDefaultCollection\(default_collection_t \*collection\)\n\{\n)#if ORIGCODE', '#if 1'),
     (r'if \(def == NULL \|\| !def->bound\)', 'if (def == NULL || !def->bound || def->type == DEFAULT_KEY)'))

edit('r_plane.c',
     (r'#define MAXVISPLANES\s+128', '#define MAXVISPLANES 1024'),
     (r'#define MAXOPENINGS\s+SCREENWIDTH\*64', '#define MAXOPENINGS (SCREENWIDTH*256)'))
edit('r_bsp.c', (r'#define MAXSEGS\s+32', '#define MAXSEGS (SCREENWIDTH/2+1)'))
edit('r_defs.h', (r'#define MAXDRAWSEGS\s+256', '#define MAXDRAWSEGS 2048'))
edit('r_things.h', (r'#define MAXVISSPRITES\s+128', '#define MAXVISSPRITES 1024'))
edit('g_game.c', (r'#define SAVEGAMESIZE\s+0x2c000', '#define SAVEGAMESIZE 0x200000'))
edit('i_oplmusic.c', (r'const music_module_t music_opl_module', 'music_module_t music_opl_module'))
